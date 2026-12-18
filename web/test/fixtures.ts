import type { FogResponse } from "@kohra/core";

export const CITY = {
  id: "patna",
  name: "Patna",
  nameHi: "पटना",
  center: { lat: 25.5941, lon: 85.1376 },
  bbox: { south: 25.55, west: 85.05, north: 25.66, east: 85.2 },
  timezone: "Asia/Kolkata",
};

/** Minimal valid GET /v1/fog payload for client and map-data tests. */
export function fogFixture(overrides: Partial<FogResponse> = {}): FogResponse {
  return {
    generatedAtMs: 1_700_000_000_000,
    source: "LIVE",
    city: CITY,
    grid: { rows: 24, cols: 24 },
    binEdgesM: [20, 30, 12_000],
    forecast: {
      available: true,
      fetchedAtMs: 1_699_999_000_000,
      provider: "open-meteo",
      sampleCount: 9,
    },
    cells: [
      {
        index: 0,
        row: 0,
        col: 0,
        center: { lat: 25.5523, lon: 85.0531 },
        bbox: { south: 25.55, west: 85.05, north: 25.5546, east: 85.0563 },
        medianM: 320,
        p10M: 110,
        p90M: 900,
        confidence: 0.72,
        level: "high",
        category: "moderate",
        reportCount: 2,
        forecastUsed: true,
        forecastM: 400,
        latestReportAgeMin: 12.5,
        nearestReportDistanceM: 240,
        prior: [0.3, 0.7],
        posterior: [0.1, 0.9],
        topReports: [],
      },
    ],
    ...overrides,
  };
}
