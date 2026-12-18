import { describe, expect, it, vi } from "vitest";
import { createRefreshForecastHandler } from "../src/lib/refresh-forecast.js";
import type { StoredForecast } from "../src/lib/repository.js";
import { InMemoryFogRepository, NOW } from "./helpers.js";

const FORECAST: StoredForecast = {
  fetchedAtMs: NOW,
  provider: "open-meteo",
  samples: [
    { lat: 25.5683, lon: 85.075, visibilityM: 900 },
    { lat: 25.605, lon: 85.125, visibilityM: 1200 },
  ],
};

function fakeLogger() {
  return { log: vi.fn(), error: vi.fn() };
}

describe("refresh-forecast scheduled handler", () => {
  it("fetches the forecast for the current time, stores it and logs a summary", async () => {
    const repo = new InMemoryFogRepository();
    const logger = fakeLogger();
    const fetchForecast = vi.fn(async () => FORECAST);
    const handler = createRefreshForecastHandler({
      repo,
      now: () => NOW,
      fetchForecast,
      logger,
    });

    const result = await handler();
    expect(fetchForecast).toHaveBeenCalledExactlyOnceWith(NOW);
    expect(repo.putForecastCalls).toBe(1);
    expect(repo.forecast).toEqual(FORECAST);
    expect(result).toEqual({ ok: true, fetchedAtMs: NOW, sampleCount: 2 });
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.log).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(logger.log.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(logged).toMatchObject({ event: "forecast_refreshed", sampleCount: 2 });
  });

  it("overwrites the previous forecast on success", async () => {
    const repo = new InMemoryFogRepository();
    repo.forecast = {
      fetchedAtMs: NOW - 30 * 60 * 1000,
      provider: "open-meteo",
      samples: [{ lat: 25.6, lon: 85.1, visibilityM: 100 }],
    };
    const handler = createRefreshForecastHandler({
      repo,
      now: () => NOW,
      fetchForecast: async () => FORECAST,
      logger: fakeLogger(),
    });
    await handler();
    expect(repo.forecast?.fetchedAtMs).toBe(NOW);
    expect(repo.forecast?.samples).toHaveLength(2);
  });

  it("preserves the previous forecast and rethrows when the fetch fails", async () => {
    const repo = new InMemoryFogRepository();
    const previous: StoredForecast = {
      fetchedAtMs: NOW - 30 * 60 * 1000,
      provider: "open-meteo",
      samples: [{ lat: 25.6, lon: 85.1, visibilityM: 100 }],
    };
    repo.forecast = previous;
    const logger = fakeLogger();
    const handler = createRefreshForecastHandler({
      repo,
      now: () => NOW,
      fetchForecast: async () => {
        throw new Error("Open-Meteo request failed with HTTP 503");
      },
      logger,
    });

    await expect(handler()).rejects.toThrow(/HTTP 503/);
    expect(repo.putForecastCalls).toBe(0);
    expect(repo.forecast).toEqual(previous);
    expect(logger.log).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(logger.error.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(logged).toMatchObject({ event: "forecast_refresh_failed" });
    expect(String(logged.message)).toContain("HTTP 503");
  });
});
