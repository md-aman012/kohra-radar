import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  GENERIC_BANDS_M,
  LANDMARK_MAX_DISTANCE_M,
  REPORT_MAX_AGE_MIN,
  REPORT_TTL_SECONDS,
  haversineMeters,
  selectLandmarksForLadder,
  type ApiErrorBody,
  type Landmark,
  type ReportCreatedResponse,
} from "@kohra/core";
import { PATNA_LANDMARKS } from "../src/lib/landmarks.js";
import { createSubmitReportHandler } from "../src/lib/submit-report.js";
import {
  InMemoryFogRepository,
  NOW,
  SALT,
  genericReportBody,
  jsonEvent,
  parseResponseBody,
} from "./helpers.js";

const USER = { lat: 25.615, lon: 85.14 };

function setup() {
  const repo = new InMemoryFogRepository();
  const handler = createSubmitReportHandler({
    repo,
    now: () => NOW,
    deviceSalt: SALT,
  });
  return { repo, handler };
}

function expectedDeviceHash(deviceId: string): string {
  return createHash("sha256")
    .update(SALT, "utf8")
    .update("\u0000")
    .update(deviceId, "utf8")
    .digest("hex");
}

function expectError(
  response: { statusCode: number; body: string },
  statusCode: number,
  code: string,
): ApiErrorBody {
  expect(response.statusCode).toBe(statusCode);
  const body = parseResponseBody<ApiErrorBody>(response);
  expect(body.error.code).toBe(code);
  expect(body.error.message.length).toBeGreaterThan(0);
  return body;
}

describe("POST /v1/reports - valid reports", () => {
  it("accepts generic reports in other Indian cities", async () => {
    const { repo, handler } = setup();
    for (const point of [{ lat: 28.6139, lon: 77.209 }, { lat: 19.076, lon: 72.8777 },
      { lat: 11.6234, lon: 92.7265 }]) {
      const response = await handler(jsonEvent(genericReportBody(point)));
      expect(response.statusCode).toBe(201);
    }
    expect(repo.entries()).toHaveLength(3);
  });
  it("stores a generic report with server-recomputed interval, hashed device and TTL", async () => {
    const { repo, handler } = setup();
    const response = await handler(
      jsonEvent(
        genericReportBody({
          deviceId: "device-secret-identifier",
          lat: 25.612349,
          lon: 85.141234,
          accuracyM: 17.5,
          genericBand: 4,
        }),
      ),
    );
    expect(response.statusCode).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    const created = parseResponseBody<ReportCreatedResponse>(response);
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created).toMatchObject({
      source: "LIVE",
      mode: "generic",
      observedAtMs: NOW,
      receivedAtMs: NOW,
      interval: { minM: GENERIC_BANDS_M[4]?.minM, maxM: GENERIC_BANDS_M[4]?.maxM },
    });
    expect(JSON.stringify(created)).not.toContain("device-secret-identifier");
    expect(JSON.stringify(created)).not.toContain("lat");

    const entries = repo.entries();
    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry).toBeDefined();
    if (entry === undefined) return;
    expect(entry.ttlEpochSeconds).toBe(Math.floor((NOW + REPORT_TTL_SECONDS * 1000) / 1000));
    expect(entry.report).toMatchObject({
      id: created.id,
      source: "LIVE",
      mode: "generic",
      minM: 500,
      maxM: 1000,
      accuracyM: 17.5,
      observedAtMs: NOW,
      receivedAtMs: NOW,
      deviceHash: expectedDeviceHash("device-secret-identifier"),
    });
    // Coordinates are rounded to 4 decimals before storage (PII minimisation).
    expect(entry.report.lat).toBe(25.6123);
    expect(entry.report.lon).toBe(85.1412);
    expect(JSON.stringify(entry.report)).not.toContain("device-secret-identifier");
  });

  it("ignores client-supplied source, distance, interval and unknown fields", async () => {
    const { repo, handler } = setup();
    const response = await handler(
      jsonEvent(
        genericReportBody({
          source: "SIM",
          minM: 1,
          maxM: 2,
          interval: { minM: 1, maxM: 2 },
          weight: 9999,
          genericBand: 6,
        }),
      ),
    );
    expect(response.statusCode).toBe(201);
    const entry = repo.entries()[0];
    expect(entry?.report.source).toBe("LIVE");
    expect(entry?.report.minM).toBe(2000);
    expect(entry?.report.maxM).toBeNull();
    const created = parseResponseBody<ReportCreatedResponse>(response);
    expect(created.source).toBe("LIVE");
    expect(created.interval).toEqual({ minM: 2000, maxM: null });
  });

  it("recomputes a landmark ladder interval from landmark IDs", async () => {
    const { repo, handler } = setup();
    const ladder = selectLandmarksForLadder(USER, PATNA_LANDMARKS);
    expect(ladder.mode).toBe("landmark");
    const visible = ladder.items[0];
    const notVisible = ladder.items[1];
    const third = ladder.items[2];
    expect(visible).toBeDefined();
    expect(notVisible).toBeDefined();
    expect(third).toBeDefined();
    if (visible === undefined || notVisible === undefined || third === undefined) return;

    const response = await handler(
      jsonEvent({
        deviceId: "device-landmark",
        lat: USER.lat,
        lon: USER.lon,
        accuracyM: 8,
        mode: "landmark",
        visibleLandmarkId: visible.landmark.id,
        notVisibleLandmarkId: notVisible.landmark.id,
      }),
    );
    expect(response.statusCode).toBe(201);
    const created = parseResponseBody<ReportCreatedResponse>(response);
    expect(created.interval.minM).toBeCloseTo(
      haversineMeters(USER, { lat: visible.landmark.lat, lon: visible.landmark.lon }),
      6,
    );
    expect(created.interval.maxM).toBeCloseTo(
      haversineMeters(USER, {
        lat: notVisible.landmark.lat,
        lon: notVisible.landmark.lon,
      }),
      6,
    );
    const stored = repo.entries()[0]?.report;
    expect(stored?.mode).toBe("landmark");
    expect(stored?.minM).toBe(created.interval.minM);
    expect(stored?.maxM).toBe(created.interval.maxM);
  });

  it("matches core interval rules for noneVisible, allVisible and visible-only selections", async () => {
    const { handler } = setup();
    const ladder = selectLandmarksForLadder(USER, PATNA_LANDMARKS);
    const first = ladder.items[0];
    const last = ladder.items[ladder.items.length - 1];
    expect(first).toBeDefined();
    expect(last).toBeDefined();
    if (first === undefined || last === undefined) return;

    const post = async (selection: Record<string, unknown>) => {
      const response = await handler(
        jsonEvent({
          deviceId: "device-selection",
          lat: USER.lat,
          lon: USER.lon,
          accuracyM: 10,
          mode: "landmark",
          ...selection,
        }),
      );
      expect(response.statusCode).toBe(201);
      return parseResponseBody<ReportCreatedResponse>(response).interval;
    };

    const none = await post({ noneVisible: true });
    expect(none.minM).toBe(0);
    const nearest = Math.min(
      ...PATNA_LANDMARKS.map((landmark) =>
        haversineMeters(USER, { lat: landmark.lat, lon: landmark.lon }),
      ),
    );
    expect(none.maxM).toBeCloseTo(nearest, 6);

    const all = await post({ allVisible: true });
    expect(all.minM).toBeCloseTo(last.distanceM, 6);
    expect(all.maxM).toBeNull();

    const visibleOnly = await post({ visibleLandmarkId: first.landmark.id });
    expect(visibleOnly.minM).toBeCloseTo(first.distanceM, 6);
    expect(visibleOnly.maxM).not.toBeNull();
    expect(visibleOnly.maxM as number).toBeGreaterThan(first.distanceM);
    expect(visibleOnly.maxM as number).toBeLessThanOrEqual(LANDMARK_MAX_DISTANCE_M);
  });

  it("accepts a past observedAtMs within the 3-hour window and derives TTL from it", async () => {
    const { repo, handler } = setup();
    const observedAtMs = NOW - 61 * 60 * 1000;
    const response = await handler(jsonEvent(genericReportBody({ observedAtMs })));
    expect(response.statusCode).toBe(201);
    const created = parseResponseBody<ReportCreatedResponse>(response);
    expect(created.observedAtMs).toBe(observedAtMs);
    expect(created.receivedAtMs).toBe(NOW);
    expect(repo.entries()[0]?.ttlEpochSeconds).toBe(
      Math.floor((observedAtMs + REPORT_TTL_SECONDS * 1000) / 1000),
    );
  });

  it("accepts clock skew up to 5 minutes and base64-encoded request bodies", async () => {
    const { handler } = setup();
    const observedAtMs = NOW + 5 * 60 * 1000;
    const body = JSON.stringify(genericReportBody({ observedAtMs }));
    const response = await handler({
      body: Buffer.from(body, "utf8").toString("base64"),
      isBase64Encoded: true,
    });
    expect(response.statusCode).toBe(201);
    expect(parseResponseBody<ReportCreatedResponse>(response).observedAtMs).toBe(observedAtMs);
  });

  it("uses unique report IDs for identical requests", async () => {
    const { repo, handler } = setup();
    const a = await handler(jsonEvent(genericReportBody()));
    const b = await handler(jsonEvent(genericReportBody()));
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    const idA = parseResponseBody<ReportCreatedResponse>(a).id;
    const idB = parseResponseBody<ReportCreatedResponse>(b).id;
    expect(idA).not.toBe(idB);
    expect(repo.reports.size).toBe(2);
  });
});

describe("POST /v1/reports - validation", () => {
  it("rejects malformed bodies without touching the repository", async () => {
    const { repo, handler } = setup();
    const cases: Array<{ event: Parameters<typeof handler>[0]; status: number; code: string }> = [
      { event: { body: null }, status: 400, code: "INVALID_JSON" },
      { event: { body: "" }, status: 400, code: "INVALID_JSON" },
      { event: { body: "{not json" }, status: 400, code: "INVALID_JSON" },
      { event: { body: "[]" }, status: 400, code: "INVALID_JSON" },
      { event: { body: "null" }, status: 400, code: "INVALID_JSON" },
      { event: { body: '"text"' }, status: 400, code: "INVALID_JSON" },
      {
        event: { body: JSON.stringify(genericReportBody({ pad: "x".repeat(20_000) })) },
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
      },
    ];
    for (const testCase of cases) {
      expectError(await handler(testCase.event), testCase.status, testCase.code);
    }
    expect(repo.reports.size).toBe(0);
  });

  it("validates required fields and their types", async () => {
    const { handler } = setup();
    const cases: Array<Record<string, unknown>> = [
      { ...genericReportBody(), deviceId: undefined },
      genericReportBody({ deviceId: "" }),
      genericReportBody({ deviceId: "   " }),
      genericReportBody({ deviceId: "d".repeat(257) }),
      genericReportBody({ deviceId: 12345 }),
      genericReportBody({ lat: undefined }),
      genericReportBody({ lat: "25.615" }),
      genericReportBody({ lat: Number.MAX_VALUE * 10 }),
      genericReportBody({ lon: null }),
      genericReportBody({ accuracyM: -1 }),
      genericReportBody({ accuracyM: "12" }),
      genericReportBody({ mode: undefined }),
      genericReportBody({ mode: "camera" }),
      genericReportBody({ mode: 5 }),
      genericReportBody({ genericBand: "2" }),
      genericReportBody({ genericBand: 1.5 }),
      { ...genericReportBody(), genericBand: undefined },
      genericReportBody({ allVisible: "yes" }),
      genericReportBody({ noneVisible: 1 }),
      genericReportBody({ visibleLandmarkId: 123 }),
      genericReportBody({ observedAtMs: "now" }),
      genericReportBody({ observedAtMs: 1.5 }),
    ];
    for (const body of cases) {
      const raw = Object.fromEntries(
        Object.entries(body).filter(([, value]) => value !== undefined),
      );
      const response = await handler(jsonEvent(raw));
      expect(response.statusCode, JSON.stringify(raw)).toBe(400);
      expect(parseResponseBody<ApiErrorBody>(response).error.code).toBeTruthy();
    }
  });

  it("rejects reports outside the India coverage envelope", async () => {
    const { repo, handler } = setup();
    const cases = [
      genericReportBody({ lat: 6.49, lon: 85.14 }),
      genericReportBody({ lat: 37.51, lon: 85.14 }),
      genericReportBody({ lat: 25.615, lon: 67.99 }),
      genericReportBody({ lat: 25.615, lon: 97.51 }),
      genericReportBody({ lat: 51.5, lon: -0.12 }),
    ];
    for (const body of cases) {
      expectError(await handler(jsonEvent(body)), 400, "OUTSIDE_SERVICE_AREA");
    }
    expect(repo.reports.size).toBe(0);
  });

  it("rejects expired and far-future observation timestamps", async () => {
    const { handler } = setup();
    const boundaryOld = NOW - REPORT_MAX_AGE_MIN * 60 * 1000;
    expectError(
      await handler(jsonEvent(genericReportBody({ observedAtMs: boundaryOld }))),
      400,
      "REPORT_EXPIRED",
    );
    expectError(
      await handler(jsonEvent(genericReportBody({ observedAtMs: boundaryOld - 5000 }))),
      400,
      "REPORT_EXPIRED",
    );
    expectError(
      await handler(jsonEvent(genericReportBody({ observedAtMs: NOW + 5 * 60 * 1000 + 1 }))),
      400,
      "INVALID_OBSERVED_AT",
    );
  });

  it("maps core selection errors to 400 responses with stable codes", async () => {
    const { handler } = setup();
    const post = (selection: Record<string, unknown>) =>
      handler(
        jsonEvent({
          deviceId: "device-errors",
          lat: USER.lat,
          lon: USER.lon,
          accuracyM: 10,
          mode: "landmark",
          ...selection,
        }),
      );

    expectError(await post({ visibleLandmarkId: "node-999999999" }), 400, "UNKNOWN_LANDMARK");
    expectError(await post({ visibleLandmarkId: "not-a-real-id" }), 400, "UNKNOWN_LANDMARK");
    expectError(await post({}), 400, "INVALID_SELECTION");
    expectError(
      await post({ visibleLandmarkId: "a", noneVisible: true, allVisible: true }),
      400,
      "INVALID_SELECTION",
    );
    expectError(
      await post({ allVisible: true, notVisibleLandmarkId: PATNA_LANDMARKS[0]?.id }),
      400,
      "INVALID_SELECTION",
    );
    // A landmark far outside the 3 km limit is rejected even if it exists.
    const far = PATNA_LANDMARKS.map((landmark: Landmark) => ({
      landmark,
      distance: haversineMeters(USER, { lat: landmark.lat, lon: landmark.lon }),
    }))
      .filter(({ distance }) => distance > LANDMARK_MAX_DISTANCE_M)
      .sort((a, b) => b.distance - a.distance)[0];
    expect(far).toBeDefined();
    if (far !== undefined) {
      expectError(await post({ visibleLandmarkId: far.landmark.id }), 400, "LANDMARK_OUT_OF_RANGE");
    }

    // Explicit notVisibleLandmarkId must be farther than the visible landmark.
    const ladder = selectLandmarksForLadder(USER, PATNA_LANDMARKS);
    const [first, second] = ladder.items;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first !== undefined && second !== undefined) {
      expectError(
        await post({
          visibleLandmarkId: second.landmark.id,
          notVisibleLandmarkId: first.landmark.id,
        }),
        400,
        "INVALID_INTERVAL",
      );
    }
  });

  it("rejects invalid generic bands", async () => {
    const { handler } = setup();
    for (const genericBand of [-1, 7, 1.5, 99]) {
      expectError(
        await handler(jsonEvent(genericReportBody({ genericBand }))),
        400,
        "INVALID_GENERIC_BAND",
      );
    }
  });

  it("fails fast when the device hash salt is missing or too short", () => {
    const repo = new InMemoryFogRepository();
    expect(() => createSubmitReportHandler({ repo, now: () => NOW, deviceSalt: "" })).toThrow(
      /DEVICE_HASH_SALT/,
    );
    expect(() =>
      createSubmitReportHandler({ repo, now: () => NOW, deviceSalt: "too-short" }),
    ).toThrow(/DEVICE_HASH_SALT/);
  });

  it("returns a clean 500 without leaking internals when persistence fails", async () => {
    const repo = new InMemoryFogRepository();
    repo.putReport = async () => {
      throw new Error("DynamoDB exploded: secret-table-name");
    };
    const originalError = console.error;
    const logged: string[] = [];
    console.error = (...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    };
    try {
      const handler = createSubmitReportHandler({ repo, now: () => NOW, deviceSalt: SALT });
      const response = await handler(jsonEvent(genericReportBody({ deviceId: "device-pii" })));
      expectError(response, 500, "INTERNAL_ERROR");
      expect(response.body).not.toContain("secret-table-name");
      expect(response.body).not.toContain("device-pii");
      expect(logged.join("\n")).not.toContain("device-pii");
    } finally {
      console.error = originalError;
    }
  });
});
