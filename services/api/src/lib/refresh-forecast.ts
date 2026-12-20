/** Scheduled refresh: fetch Open-Meteo visibility and overwrite FORECAST#LATEST. */

import type { FogRepository, StoredForecast } from "./repository.js";

export interface RefreshForecastDeps {
  repo: FogRepository;
  now: () => number;
  fetchForecast: (nowMs: number) => Promise<StoredForecast>;
  tileId?: string;
  logger?: Pick<Console, "log" | "error">;
}

export interface RefreshForecastResult {
  ok: true;
  fetchedAtMs: number;
  sampleCount: number;
}

export function createRefreshForecastHandler(deps: RefreshForecastDeps) {
  const logger = deps.logger ?? console;

  return async (): Promise<RefreshForecastResult> => {
    const nowMs = deps.now();
    try {
      // A failed fetch throws before putForecast, so the previous forecast is preserved.
      const forecast = await deps.fetchForecast(nowMs);
      await deps.repo.putForecast(forecast, deps.tileId);
      logger.log(
        JSON.stringify({
          event: "forecast_refreshed",
          fetchedAtMs: forecast.fetchedAtMs,
          provider: forecast.provider,
          sampleCount: forecast.samples.length,
        }),
      );
      return {
        ok: true,
        fetchedAtMs: forecast.fetchedAtMs,
        sampleCount: forecast.samples.length,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      logger.error(JSON.stringify({ event: "forecast_refresh_failed", message }));
      throw error;
    }
  };
}
