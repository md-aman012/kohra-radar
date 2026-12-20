import { describe, expect, it } from "vitest";
import { tileForPoint, type FogResponse } from "@kohra/core";
import { createGetFogHandler } from "../src/lib/get-fog.js";
import { getLocalForecast, listLocalReports } from "../src/lib/local-fog.js";
import { InMemoryFogRepository, NOW, parseResponseBody } from "./helpers.js";

describe("local India fog", () => {
  it("returns the requested city tile and rejects invalid coordinates", async () => {
    const repo = new InMemoryFogRepository();
    const handler = createGetFogHandler({ repo, now: () => NOW });
    const response = await handler({ queryStringParameters: { lat: "19.076", lon: "72.8777" } });
    expect(response.statusCode).toBe(200);
    const fog = parseResponseBody<FogResponse>(response);
    expect(fog.city.id).toBe(tileForPoint({ lat: 19.076, lon: 72.8777 }).id);
    expect(fog.cells).toHaveLength(576);
    expect((await handler({ queryStringParameters: { lat: "19" } })).statusCode).toBe(400);
  });
  it("caches forecasts by tile and includes adjacent report tiles", async () => {
    const repo = new InMemoryFogRepository();
    const tile = tileForPoint({ lat: 19.076, lon: 72.8777 });
    const ids: Array<string | undefined> = [];
    const original = repo.listReportsSince.bind(repo);
    repo.listReportsSince = async (source, since, id) => {
      ids.push(id);
      return original(source, since, id);
    };
    await listLocalReports(repo, tile, "LIVE", NOW);
    expect(new Set(ids).size).toBeGreaterThan(1);
    let calls = 0;
    const fetch = async () => {
      calls++;
      return { fetchedAtMs: NOW, provider: "test", samples: [{ ...tile.center, visibilityM: 500 }] };
    };
    await getLocalForecast(repo, tile, NOW, fetch);
    await getLocalForecast(repo, tile, NOW + 1000, fetch);
    expect(calls).toBe(1);
  });
});
