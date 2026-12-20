/**
 * In-process fog cell lookup with a 30 s cache for Convoy Guard.
 * Reuses Part 1 @kohra/core fusion and Part 1 DynamoFogRepository directly.
 */

import {
  buildGrid,
  inIndiaCoverage,
  tileForPoint,
  CONVOY_FOG_CACHE_TTL_MS,
  fuseCell,
  interpolateForecastVisibility,
  isInsideBbox,
  type ConfidenceLevel,
  type FogContext,
  type LatLon,
  type Source,
  type VisibilityCategory,
} from "@kohra/core";
import type { FogRepository } from "../repository.js";
import { getLocalForecast, listLocalReports, type TileForecastFetcher } from "../local-fog.js";

export interface ConvoyFogCellSummary extends FogContext {
  cellIndex: number | null;
  available: boolean;
  source: Source;
  level: ConfidenceLevel | null;
  category: VisibilityCategory | null;
  reportCount: number;
  forecastUsed: boolean;
  fetchedAtMs: number | null;
  prior?: number[];
  posterior?: number[];
  binEdgesM?: number[];
}

interface CacheEntry {
  summary: ConvoyFogCellSummary;
  expiresAtMs: number;
}

export function findCityCell(point: LatLon) {
  if (!inIndiaCoverage(point)) return null;
  for (const cell of buildGrid(tileForPoint(point).bbox)) {
    if (isInsideBbox(point, cell.bbox)) return cell;
  }
  return null;
}

export class ConvoyFogCache {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly fogRepo: FogRepository,
    private readonly ttlMs: number = CONVOY_FOG_CACHE_TTL_MS,
    private readonly fetchForecast?: TileForecastFetcher,
  ) {}

  async getFogForPosition(
    point: LatLon,
    source: Source,
    nowMs: number,
  ): Promise<ConvoyFogCellSummary> {
    const cell = findCityCell(point);
    if (cell === null) {
      return {
        cellIndex: null,
        available: false,
        source,
        visibilityP10M: null,
        medianM: null,
        confidence: null,
        level: null,
        category: null,
        reportCount: 0,
        forecastUsed: false,
        fetchedAtMs: null,
      };
    }

    const tile = tileForPoint(point);
    const cacheKey = `${source}#${tile.id}#${cell.index}`;
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined && cached.expiresAtMs > nowMs) {
      return cached.summary;
    }

    const [reports, forecast] = await Promise.all([
      listLocalReports(this.fogRepo, tile, source, nowMs),
      getLocalForecast(this.fogRepo, tile, nowMs, this.fetchForecast),
    ]);

    const isolatedReports = reports.filter((r) => r.source === source);
    const hasForecast = forecast !== null && forecast.samples.length > 0;
    const forecastVisibilityM = hasForecast
      ? interpolateForecastVisibility(forecast.samples, cell.center)
      : null;

    const result = fuseCell({
      cell: cell.center,
      nowMs,
      forecastVisibilityM,
      reports: isolatedReports,
    });

    const available = result.forecastUsed || result.reportCount > 0;
    const summary: ConvoyFogCellSummary = {
      cellIndex: cell.index,
      available,
      source,
      visibilityP10M: available ? Math.round(result.p10M) : null,
      medianM: available ? Math.round(result.medianM) : null,
      confidence: Math.round(result.confidence * 1000) / 1000,
      level: result.level,
      category: result.category,
      reportCount: result.reportCount,
      forecastUsed: result.forecastUsed,
      fetchedAtMs: hasForecast ? forecast.fetchedAtMs : null,
      prior: result.prior.map((p) => Math.round(p * 1e6) / 1e6),
      posterior: result.posterior.map((p) => Math.round(p * 1e6) / 1e6),
      binEdgesM: result.binEdgesM,
    };

    this.cache.set(cacheKey, { summary, expiresAtMs: nowMs + this.ttlMs });
    return summary;
  }

  clear(): void {
    this.cache.clear();
  }
}
