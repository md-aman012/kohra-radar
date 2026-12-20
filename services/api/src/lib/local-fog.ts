import {
  CITY, MS_PER_MINUTE, REPORT_MAX_AGE_MIN, REPORT_MAX_RANGE_M, tilesNear,
  type GeoTile, type Source,
} from "@kohra/core";
import type { FogRepository, StoredForecast } from "./repository.js";

export type TileForecastFetcher = (nowMs: number, tile: GeoTile) => Promise<StoredForecast>;
const FORECAST_FRESH_MS = 30 * MS_PER_MINUTE;
const legacyTiles = new Set(tilesNear(CITY.bbox, 0).map((tile) => tile.id));

/** Include the surrounding tiles so reports across tile edges still contribute. */
export async function listLocalReports(repo: FogRepository, tile: GeoTile, source: Source, nowMs: number) {
  const since = nowMs - REPORT_MAX_AGE_MIN * MS_PER_MINUTE - 1000;
  const nearby = tilesNear(tile.bbox, REPORT_MAX_RANGE_M);
  const requests = nearby.map((t) => repo.listReportsSince(source, since, t.id));
  // Read pre-tiling Patna reports until their existing TTLs expire.
  if (nearby.some((t) => legacyTiles.has(t.id))) requests.push(repo.listReportsSince(source, since));
  const reports = (await Promise.all(requests)).flat();
  return [...new Map(reports.map((report) => [report.id, report])).values()];
}

export async function getLocalForecast(
  repo: FogRepository, tile: GeoTile, nowMs: number, fetchForecast?: TileForecastFetcher,
): Promise<StoredForecast | null> {
  const cached = await repo.getForecast(tile.id);
  if (cached !== null && nowMs >= cached.fetchedAtMs && nowMs - cached.fetchedAtMs < FORECAST_FRESH_MS) {
    return cached;
  }
  if (fetchForecast === undefined) return null;
  try {
    const forecast = await fetchForecast(nowMs, tile);
    await repo.putForecast(forecast, tile.id);
    return forecast;
  } catch {
    // Reports remain usable when the forecast provider is unavailable.
    return null;
  }
}
