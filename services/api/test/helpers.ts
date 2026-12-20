import { tileForPoint, type FusionReport, type Source } from "@kohra/core";
import type { FogRepository, StoredForecast, StoredReport } from "../src/lib/repository.js";

export const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
export const SALT = "kohra-test-salt-at-least-16-chars";

export interface StoredReportEntry {
  report: StoredReport;
  ttlEpochSeconds: number;
}

/** In-memory FogRepository for handler tests. */
export class InMemoryFogRepository implements FogRepository {
  readonly reports = new Map<string, StoredReportEntry>();
  forecast: StoredForecast | null = null;
  putForecastCalls = 0;

  async putReport(report: StoredReport, ttlEpochSeconds: number): Promise<void> {
    this.reports.set(`${report.source}:${report.id}`, { report, ttlEpochSeconds });
  }

  async listReportsSince(source: Source, sinceObservedAtMs: number, tileId?: string): Promise<FusionReport[]> {
    return [...this.reports.values()]
      .filter(
        (entry) => entry.report.source === source && entry.report.observedAtMs >= sinceObservedAtMs &&
          (tileId === undefined || tileForPoint(entry.report).id === tileId),
      )
      .sort(
        (a, b) =>
          a.report.observedAtMs - b.report.observedAtMs || a.report.id.localeCompare(b.report.id),
      )
      .map(({ report }) => ({
        id: report.id,
        lat: report.lat,
        lon: report.lon,
        accuracyM: report.accuracyM,
        mode: report.mode,
        minM: report.minM,
        maxM: report.maxM,
        observedAtMs: report.observedAtMs,
        source: report.source,
      }));
  }

  async getForecast(): Promise<StoredForecast | null> {
    return this.forecast === null ? null : structuredClone(this.forecast);
  }

  async putForecast(forecast: StoredForecast): Promise<void> {
    this.putForecastCalls++;
    this.forecast = structuredClone(forecast);
  }

  entries(): StoredReportEntry[] {
    return [...this.reports.values()];
  }
}

export function jsonEvent(payload: unknown): {
  body: string;
  isBase64Encoded: boolean;
  queryStringParameters: null;
} {
  return { body: JSON.stringify(payload), isBase64Encoded: false, queryStringParameters: null };
}

export function parseResponseBody<T>(response: { body: string }): T {
  return JSON.parse(response.body) as T;
}

/** A syntactically plausible report body at the dense centre of Patna. */
export function genericReportBody(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    deviceId: "device-test-0001",
    lat: 25.615,
    lon: 85.14,
    accuracyM: 12,
    mode: "generic",
    genericBand: 2,
    ...overrides,
  };
}
