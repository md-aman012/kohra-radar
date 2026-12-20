import { describe, expect, it, vi } from "vitest";
import {
  CITY,
  CONVOY_CONNECTION_TTL_SECONDS,
  CONVOY_HAZARD_TTL_SECONDS,
  CONVOY_POSITION_TTL_SECONDS,
  unprojectFromLocalMeters,
} from "@kohra/core";
import { createConnectHandler } from "../src/lib/convoy/connect.js";
import { createDisconnectHandler } from "../src/lib/convoy/disconnect.js";
import { ConvoyFogCache } from "../src/lib/convoy/fog-cache.js";
import {
  createListHazardsHandler,
  createPostHazardHandler,
} from "../src/lib/convoy/hazards-http.js";
import { createOnHazardHandler } from "../src/lib/convoy/on-hazard.js";
import { createOnPositionHandler } from "../src/lib/convoy/on-position.js";
import { createPingHandler } from "../src/lib/convoy/ping.js";
import { FakeWsPublisher, InMemoryConvoyRepository, makeWsEvent } from "./convoy-helpers.js";
import { InMemoryFogRepository } from "./helpers.js";

const BASE_MS = Date.parse("2026-12-19T03:00:00Z");

describe("convoy WebSocket lifecycle and ping", () => {
  it("stores connection with 2h TTL on $connect and cleans up connection + vehicle on $disconnect", async () => {
    const repo = new InMemoryConvoyRepository();
    const connect = createConnectHandler({ repo, now: () => BASE_MS });
    const disconnect = createDisconnectHandler({ repo, now: () => BASE_MS + 5000 });

    const cRes = await connect(makeWsEvent("conn-1"));
    expect(cRes.statusCode).toBe(200);
    const conn = await repo.getConnection("conn-1");
    expect(conn?.expiresAt).toBe(Math.floor(BASE_MS / 1000) + CONVOY_CONNECTION_TTL_SECONDS);

    await repo.updateConnectionRate({
      connectionId: "conn-1",
      vehicleId: "veh-1",
      rateWindowStartMs: BASE_MS,
      rateCount: 1,
      expiresAt: Math.floor(BASE_MS / 1000) + CONVOY_CONNECTION_TTL_SECONDS,
    });
    await repo.putVehicle({
      vehicleId: "veh-1",
      lat: CITY.center.lat,
      lon: CITY.center.lon,
      speedMs: 10,
      headingDeg: 90,
      accuracyM: 5,
      tsMs: BASE_MS,
      source: "LIVE",
      connectionId: "conn-1",
      expiresAt: Math.floor(BASE_MS / 1000) + CONVOY_POSITION_TTL_SECONDS,
      brakeState: {
        samples: [],
        consecutiveBrakeCount: 0,
        lastSmoothedSpeedMs: null,
        lastSmoothedTsMs: null,
        lastEventTsMs: null,
      },
    });

    const dRes = await disconnect(makeWsEvent("conn-1"));
    expect(dRes.statusCode).toBe(200);
    expect(await repo.getConnection("conn-1")).toBeNull();
    expect(await repo.getVehicle("veh-1")).toBeNull();
  });

  it("responds with pong on ping", async () => {
    const publisher = new FakeWsPublisher();
    const ping = createPingHandler({ publisher, now: () => BASE_MS });

    const res = await ping(makeWsEvent("conn-p", { action: "ping", ts: 12345 }));
    expect(res.statusCode).toBe(200);
    const posts = publisher.postsFor("conn-p");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.payload).toEqual({ action: "pong", ts: BASE_MS, clientTs: 12345 });
  });
});

describe("convoy WebSocket pos handler", () => {
  it("validates payload bounds and rejects oversize messages without logging raw coordinates", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const repo = new InMemoryConvoyRepository();
    const fogRepo = new InMemoryFogRepository();
    const publisher = new FakeWsPublisher();
    const onPos = createOnPositionHandler({
      repo,
      fogCache: new ConvoyFogCache(fogRepo),
      publisher,
      now: () => BASE_MS,
    });

    // Outside bbox
    const outRes = await onPos(
      makeWsEvent("c1", {
        action: "pos",
        vehicleId: "v1",
        lat: 51.5,
        lon: -0.12,
        speedMs: 10,
        headingDeg: 90,
        accuracyM: 5,
      }),
    );
    expect(outRes.statusCode).toBe(400);
    expect(publisher.postsFor("c1")[0]?.payload.code).toBe("OUTSIDE_SERVICE_AREA");

    // Payload > 2 KB
    const bigRes = await onPos(makeWsEvent("c1", JSON.stringify({ pad: "x".repeat(2100) })));
    expect(bigRes.statusCode).toBe(400);

    // Invalid speed
    const spdRes = await onPos(
      makeWsEvent("c1", {
        action: "pos",
        vehicleId: "v1",
        lat: CITY.center.lat,
        lon: CITY.center.lon,
        speedMs: 99,
        headingDeg: 90,
        accuracyM: 5,
      }),
    );
    expect(spdRes.statusCode).toBe(400);

    const logged = logSpy.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).not.toContain("28.6139");
    expect(logged).not.toContain("77.209");
    logSpy.mockRestore();
  });

  it("enforces 2 msg/s per-connection rate limit", async () => {
    let nowMs = BASE_MS;
    const repo = new InMemoryConvoyRepository();
    const fogRepo = new InMemoryFogRepository();
    const publisher = new FakeWsPublisher();
    const connect = createConnectHandler({ repo, now: () => nowMs });
    const onPos = createOnPositionHandler({
      repo,
      fogCache: new ConvoyFogCache(fogRepo),
      publisher,
      now: () => nowMs,
    });

    await connect(makeWsEvent("c1"));
    const body = {
      action: "pos",
      vehicleId: "v1",
      lat: CITY.center.lat,
      lon: CITY.center.lon,
      speedMs: 10,
      headingDeg: 90,
      accuracyM: 5,
    };

    expect((await onPos(makeWsEvent("c1", body))).statusCode).toBe(200);
    nowMs += 200;
    expect((await onPos(makeWsEvent("c1", body))).statusCode).toBe(200);
    nowMs += 200;
    expect((await onPos(makeWsEvent("c1", body))).statusCode).toBe(429);
    // Next second window allows messages again
    nowMs += 700;
    expect((await onPos(makeWsEvent("c1", body))).statusCode).toBe(200);
  });

  it("returns neighbours, fog-adjusted risks, and caches fog cells for 30 s", async () => {
    let nowMs = BASE_MS;
    const repo = new InMemoryConvoyRepository();
    const fogRepo = new InMemoryFogRepository();
    const listReportsSpy = vi.spyOn(fogRepo, "listReportsSince");
    await fogRepo.putForecast({
      fetchedAtMs: BASE_MS,
      provider: "open-meteo",
      samples: [{ lat: CITY.center.lat, lon: CITY.center.lon, visibilityM: 90 }],
    });

    const publisher = new FakeWsPublisher();
    const fogCache = new ConvoyFogCache(fogRepo, 30_000);
    const onPos = createOnPositionHandler({ repo, fogCache, publisher, now: () => nowMs });

    const leadCoords = unprojectFromLocalMeters({ eastM: 85, northM: 0 }, CITY.center);
    await onPos(
      makeWsEvent("c-lead", {
        action: "pos",
        vehicleId: "lead",
        lat: leadCoords.lat,
        lon: leadCoords.lon,
        speedMs: 12,
        headingDeg: 90,
        accuracyM: 5,
        source: "SIM",
      }),
    );

    await onPos(
      makeWsEvent("c-ego", {
        action: "pos",
        vehicleId: "ego",
        lat: CITY.center.lat,
        lon: CITY.center.lon,
        speedMs: 22,
        headingDeg: 90,
        accuracyM: 5,
        source: "SIM",
      }),
    );

    const egoState = publisher.postsFor("c-ego").at(-1)?.payload;
    expect(egoState?.action).toBe("state");
    const neighbours = egoState?.neighbours as Array<{
      vehicleId: string;
      risk: { level: string; fogAdjusted: boolean };
    }>;
    expect(neighbours).toHaveLength(1);
    expect(neighbours[0]?.vehicleId).toBe("lead");
    expect(neighbours[0]?.risk.fogAdjusted).toBe(true);
    expect(["warning", "critical"]).toContain(neighbours[0]?.risk.level);

    // Same cell within 30 s hits cache
    const callsAfterTwo = listReportsSpy.mock.calls.length;
    nowMs += 5000;
    await onPos(
      makeWsEvent("c-ego", {
        action: "pos",
        vehicleId: "ego",
        lat: CITY.center.lat,
        lon: CITY.center.lon,
        speedMs: 22,
        headingDeg: 90,
        accuracyM: 5,
        source: "SIM",
      }),
    );
    expect(listReportsSpy.mock.calls.length).toBe(callsAfterTwo);
  });

  it("detects sudden braking, logs event, pushes brake_alert behind, and deletes 410 stale connections", async () => {
    let nowMs = BASE_MS;
    const repo = new InMemoryConvoyRepository();
    const fogRepo = new InMemoryFogRepository();
    const publisher = new FakeWsPublisher();
    const onPos = createOnPositionHandler({
      repo,
      fogCache: new ConvoyFogCache(fogRepo),
      publisher,
      now: () => nowMs,
      makeId: () => "ev-brake-1",
    });

    const leadPos = unprojectFromLocalMeters({ eastM: 120, northM: 0 }, CITY.center);
    const stalePos = unprojectFromLocalMeters({ eastM: 20, northM: 0 }, CITY.center);
    const oncomingPos = unprojectFromLocalMeters({ eastM: 200, northM: 0 }, CITY.center);

    // Behind vehicle (active)
    await onPos(
      makeWsEvent("c-behind", {
        action: "pos",
        vehicleId: "behind",
        lat: CITY.center.lat,
        lon: CITY.center.lon,
        speedMs: 22,
        headingDeg: 90,
        accuracyM: 5,
      }),
    );
    // Behind vehicle (stale 410)
    await onPos(
      makeWsEvent("c-stale", {
        action: "pos",
        vehicleId: "stale-veh",
        lat: stalePos.lat,
        lon: stalePos.lon,
        speedMs: 20,
        headingDeg: 90,
        accuracyM: 5,
      }),
    );
    publisher.goneConnections.add("c-stale");

    // Oncoming vehicle (must NOT receive brake alert)
    await onPos(
      makeWsEvent("c-oncoming", {
        action: "pos",
        vehicleId: "oncoming",
        lat: oncomingPos.lat,
        lon: oncomingPos.lon,
        speedMs: 20,
        headingDeg: 270,
        accuracyM: 5,
      }),
    );

    publisher.clear();

    const speeds = [25, 25, 25, 21, 17, 13, 9];
    for (const speedMs of speeds) {
      await onPos(
        makeWsEvent("c-lead", {
          action: "pos",
          vehicleId: "lead",
          lat: leadPos.lat,
          lon: leadPos.lon,
          speedMs,
          headingDeg: 90,
          accuracyM: 5,
        }),
      );
      nowMs += 1000;
    }

    const behindAlerts = publisher
      .postsFor("c-behind")
      .filter((p) => p.payload.action === "brake_alert");
    expect(behindAlerts.length).toBeGreaterThanOrEqual(1);
    expect(behindAlerts[0]?.payload.brakingVehicleId).toBe("lead");

    // Oncoming did not receive brake_alert
    expect(
      publisher.postsFor("c-oncoming").filter((p) => p.payload.action === "brake_alert"),
    ).toHaveLength(0);

    // Stale 410 connection and vehicle were deleted
    expect(await repo.getConnection("c-stale")).toBeNull();
    expect(await repo.getVehicle("stale-veh")).toBeNull();

    // Event persisted
    expect(repo.events.has("ev-brake-1")).toBe(true);
  });
});

describe("convoy hazards (WebSocket and HTTP)", () => {
  it("stores hazard with 30 min TTL and pushes only to approaching vehicles", async () => {
    const repo = new InMemoryConvoyRepository();
    const publisher = new FakeWsPublisher();
    const onPos = createOnPositionHandler({
      repo,
      fogCache: new ConvoyFogCache(new InMemoryFogRepository()),
      publisher,
      now: () => BASE_MS,
    });
    const onHazard = createOnHazardHandler({
      repo,
      publisher,
      now: () => BASE_MS,
      makeId: () => "hz-1",
    });

    const hazardPos = unprojectFromLocalMeters({ eastM: 600, northM: 0 }, CITY.center);
    const awayPos = unprojectFromLocalMeters({ eastM: 900, northM: 0 }, CITY.center);

    // Approaching vehicle (eastbound from center -> hazard at +600 m)
    await onPos(
      makeWsEvent("c-approach", {
        action: "pos",
        vehicleId: "approach",
        lat: CITY.center.lat,
        lon: CITY.center.lon,
        speedMs: 18,
        headingDeg: 90,
        accuracyM: 5,
        source: "SIM",
      }),
    );
    // Vehicle moving away (eastbound past hazard at +900 m)
    await onPos(
      makeWsEvent("c-away", {
        action: "pos",
        vehicleId: "away",
        lat: awayPos.lat,
        lon: awayPos.lon,
        speedMs: 18,
        headingDeg: 90,
        accuracyM: 5,
        source: "SIM",
      }),
    );
    publisher.clear();

    const res = await onHazard(
      makeWsEvent("c-reporter", {
        action: "hazard",
        type: "stopped_vehicle",
        lat: hazardPos.lat,
        lon: hazardPos.lon,
        source: "SIM",
      }),
    );
    expect(res.statusCode).toBe(200);
    expect(repo.hazards.get("hz-1")?.expiresAt).toBe(
      Math.floor(BASE_MS / 1000) + CONVOY_HAZARD_TTL_SECONDS,
    );
    expect(publisher.postsFor("c-approach")[0]?.payload.action).toBe("hazard_alert");
    expect(publisher.postsFor("c-away")).toHaveLength(0);
    expect(publisher.postsFor("c-reporter")[0]?.payload.action).toBe("hazard_ack");
  });

  it("supports HTTP POST /v1/hazards and GET /v1/hazards with radius filtering", async () => {
    const repo = new InMemoryConvoyRepository();
    const post = createPostHazardHandler({ repo, now: () => BASE_MS, makeId: () => "hz-http" });
    const list = createListHazardsHandler({ repo, now: () => BASE_MS });

    const postRes = await post({
      body: JSON.stringify({
        type: "obstruction",
        lat: CITY.center.lat,
        lon: CITY.center.lon,
        source: "LIVE",
      }),
    });
    expect(postRes.statusCode).toBe(201);

    const nearRes = await list({
      queryStringParameters: {
        lat: String(CITY.center.lat),
        lon: String(CITY.center.lon),
        radiusM: "500",
      },
    });
    expect(nearRes.statusCode).toBe(200);
    expect(JSON.parse(nearRes.body).count).toBe(1);

    const farPos = unprojectFromLocalMeters({ eastM: 5000, northM: 0 }, CITY.center);
    const farRes = await list({
      queryStringParameters: {
        lat: String(farPos.lat),
        lon: String(farPos.lon),
        radiusM: "500",
      },
    });
    expect(farRes.statusCode).toBe(200);
    expect(JSON.parse(farRes.body).count).toBe(0);
  });
});
