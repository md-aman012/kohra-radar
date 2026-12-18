/** GET /v1/fog: fuse stored reports + forecast prior into the 24x24 Patna grid. */

import {
  CITY,
  FUSION_BIN_EDGES,
  GRID_COLS,
  GRID_ROWS,
  MS_PER_MINUTE,
  REPORT_MAX_AGE_MIN,
  buildGrid,
  fuseCell,
  interpolateForecastVisibility,
  type ContributingReport,
  type FogCell,
  type FogForecastSummary,
  type FogResponse,
  type FusionReport,
  type Source,
} from "@kohra/core";
import { CITY_SUMMARY } from "./city.js";
import {
  ApiError,
  errorToResponse,
  jsonResponse,
  type ApiResponse,
  type HttpApiEvent,
} from "./http.js";
import type { FogRepository, StoredForecast } from "./repository.js";

export interface GetFogDeps {
  repo: FogRepository;
  now: () => number;
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function parseFogSource(event: HttpApiEvent): Source {
  const raw = event.queryStringParameters?.source;
  if (raw === undefined || raw === null || raw === "") return "LIVE";
  if (raw === "LIVE" || raw === "SIM") return raw;
  throw new ApiError(400, "INVALID_SOURCE", "source must be LIVE or SIM");
}

function formatTopReports(reports: readonly ContributingReport[]): ContributingReport[] {
  return reports.map((report) => ({
    ...report,
    distanceM: Math.round(report.distanceM),
    ageMin: round(report.ageMin, 1),
    weight: round(report.weight, 4),
  }));
}

export function buildFogResponse(input: {
  nowMs: number;
  source: Source;
  reports: readonly FusionReport[];
  forecast: StoredForecast | null;
}): FogResponse {
  const { nowMs, source } = input;
  // Defensive dataset isolation: never mix LIVE and SIM reports in one view.
  const reports = input.reports.filter((report) => report.source === source);
  const forecast =
    input.forecast !== null && input.forecast.samples.length > 0 ? input.forecast : null;

  const forecastSummary: FogForecastSummary =
    forecast !== null
      ? {
          available: true,
          fetchedAtMs: forecast.fetchedAtMs,
          provider: forecast.provider,
          sampleCount: forecast.samples.length,
        }
      : { available: false, fetchedAtMs: null, provider: null, sampleCount: 0 };

  const cells: FogCell[] = buildGrid(CITY.bbox).map((gridCell) => {
    const forecastVisibilityM =
      forecast !== null ? interpolateForecastVisibility(forecast.samples, gridCell.center) : null;
    const result = fuseCell({
      cell: gridCell.center,
      nowMs,
      forecastVisibilityM,
      reports,
    });

    return {
      index: gridCell.index,
      row: gridCell.row,
      col: gridCell.col,
      center: gridCell.center,
      bbox: gridCell.bbox,
      medianM: Math.round(result.medianM),
      p10M: Math.round(result.p10M),
      p90M: Math.round(result.p90M),
      confidence: round(result.confidence, 3),
      level: result.level,
      category: result.category,
      reportCount: result.reportCount,
      forecastUsed: result.forecastUsed,
      forecastM: result.forecastM === null ? null : Math.round(result.forecastM),
      latestReportAgeMin:
        result.latestReportAgeMin === null ? null : round(result.latestReportAgeMin, 1),
      nearestReportDistanceM:
        result.nearestReportDistanceM === null ? null : Math.round(result.nearestReportDistanceM),
      prior: result.prior.map((p) => round(p, 6)),
      posterior: result.posterior.map((p) => round(p, 6)),
      topReports: formatTopReports(result.topReports),
    };
  });

  return {
    generatedAtMs: nowMs,
    source,
    city: CITY_SUMMARY,
    grid: { rows: GRID_ROWS, cols: GRID_COLS },
    binEdgesM: [...FUSION_BIN_EDGES],
    forecast: forecastSummary,
    cells,
  };
}

export function createGetFogHandler(deps: GetFogDeps) {
  return async (event: HttpApiEvent): Promise<ApiResponse> => {
    try {
      const source = parseFogSource(event);
      const nowMs = deps.now();
      const sinceMs = nowMs - REPORT_MAX_AGE_MIN * MS_PER_MINUTE - 1000;
      const [reports, forecast] = await Promise.all([
        deps.repo.listReportsSince(source, sinceMs),
        deps.repo.getForecast(),
      ]);
      const payload = buildFogResponse({ nowMs, source, reports, forecast });
      return jsonResponse(200, payload, { "cache-control": "no-store" });
    } catch (error) {
      return errorToResponse(error, "get-fog");
    }
  };
}
