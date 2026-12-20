import { describe, expect, it } from "vitest";
import {
  CITY,
  FUSION_BIN_EDGES,
  GRID_COLS,
  GRID_ROWS,
  MS_PER_MINUTE,
  REPORT_MAX_AGE_MIN,
  buildGrid,
  tileForPoint,
  fuseCell,
  type ApiErrorBody,
  type FogCell,
  type FogResponse,
  type FusionReport,
} from "@kohra/core";
import { createGetFogHandler } from "../src/lib/get-fog.js";
import { createSubmitReportHandler } from "../src/lib/submit-report.js";
import {
  InMemoryFogRepository,
  NOW,
  SALT,
  genericReportBody,
  jsonEvent,
  parseResponseBody,
} from "./helpers.js";

const GRID = buildGrid(tileForPoint(CITY.center).bbox);
const CENTER_CELL = GRID[300];
const CORNER_CELL = GRID[0];
if (CENTER_CELL === undefined || CORNER_CELL === undefined) {
  throw new Error("Expected a full grid");
}

function setup() {
  const repo = new InMemoryFogRepository();
  const getFog = createGetFogHandler({ repo, now: () => NOW });
  const submit = createSubmitReportHandler({ repo, now: () => NOW, deviceSalt: SALT });
  return { repo, getFog, submit };
}

async function fetchFog(
  handler: ReturnType<typeof createGetFogHandler>,
  source?: string,
): Promise<FogResponse> {
  const response = await handler({
    queryStringParameters: source === undefined ? null : { source },
  });
  expect(response.statusCode).toBe(200);
  return parseResponseBody<FogResponse>(response);
}

const SAMPLE_FORECAST = {
  fetchedAtMs: NOW - 5 * 60 * 1000,
  provider: "open-meteo",
  samples: [{ lat: 25.605, lon: 85.125, visibilityM: 320 }],
};

describe("GET /v1/fog - grid and priors", () => {
  it("returns a 576-cell grid with 27-bin prior/posterior and no evidence", async () => {
    const { getFog } = setup();
    const response = await getFog({});
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    const fog = parseResponseBody<FogResponse>(response);

    expect(fog.generatedAtMs).toBe(NOW);
    expect(fog.source).toBe("LIVE");
    expect(fog.grid).toEqual({ rows: GRID_ROWS, cols: GRID_COLS });
    expect(fog.binEdgesM).toEqual([...FUSION_BIN_EDGES]);
    expect(fog.binEdgesM).toHaveLength(28);
    expect(fog.forecast).toEqual({
      available: false,
      fetchedAtMs: null,
      provider: null,
      sampleCount: 0,
    });
    expect(fog.cells).toHaveLength(GRID_ROWS * GRID_COLS);

    const expected = fuseCell({
      cell: CENTER_CELL.center,
      nowMs: NOW,
      forecastVisibilityM: null,
      reports: [],
    });

    let priorSum = 0;
    for (const [index, cell] of fog.cells.entries()) {
      const gridCell = GRID[index];
      expect(gridCell).toBeDefined();
      if (gridCell === undefined) continue;
      expect(cell.index).toBe(gridCell.index);
      expect(cell.row).toBe(gridCell.row);
      expect(cell.col).toBe(gridCell.col);
      expect(cell.center).toEqual(gridCell.center);
      expect(cell.bbox).toEqual(gridCell.bbox);
      expect(cell.prior).toHaveLength(27);
      expect(cell.posterior).toHaveLength(27);
      expect(cell.posterior).toEqual(cell.prior);
      expect(cell.reportCount).toBe(0);
      expect(cell.forecastUsed).toBe(false);
      expect(cell.forecastM).toBeNull();
      expect(cell.latestReportAgeMin).toBeNull();
      expect(cell.nearestReportDistanceM).toBeNull();
      expect(cell.topReports).toEqual([]);
      // No forecast prior => confidence capped at 0.34 => "low".
      expect(cell.confidence).toBeLessThanOrEqual(0.341);
      expect(cell.level).toBe("low");
      expect(cell.p10M).toBeLessThanOrEqual(cell.medianM);
      expect(cell.medianM).toBeLessThanOrEqual(cell.p90M);
      priorSum += cell.prior.reduce((sum, p) => sum + p, 0);
    }
    // Every cell prior sums to ~1 after 6-decimal rounding.
    expect(priorSum / fog.cells.length).toBeCloseTo(1, 3);
    expect(fog.cells[300]?.medianM).toBe(Math.round(expected.medianM));
    expect(fog.cells[300]?.p10M).toBe(Math.round(expected.p10M));
    expect(fog.cells[300]?.p90M).toBe(Math.round(expected.p90M));
    expect(fog.cells[300]?.posterior).toEqual(expected.prior.map((p) => Math.round(p * 1e6) / 1e6));
  });

  it("uses the stored forecast prior when no reports exist", async () => {
    const { repo, getFog } = setup();
    repo.forecast = SAMPLE_FORECAST;
    const fog = await fetchFog(getFog);

    expect(fog.forecast).toEqual({
      available: true,
      fetchedAtMs: SAMPLE_FORECAST.fetchedAtMs,
      provider: "open-meteo",
      sampleCount: 1,
    });
    const expected = fuseCell({
      cell: CENTER_CELL.center,
      nowMs: NOW,
      forecastVisibilityM: 320,
      reports: [],
    });
    const cell = fog.cells[300] as FogCell;
    expect(cell.forecastUsed).toBe(true);
    expect(cell.forecastM).toBe(320);
    expect(cell.reportCount).toBe(0);
    expect(cell.posterior).toEqual(cell.prior);
    expect(cell.medianM).toBe(Math.round(expected.medianM));
    expect(cell.p10M).toBe(Math.round(expected.p10M));
    expect(cell.p90M).toBe(Math.round(expected.p90M));
    expect(cell.posterior).toEqual(expected.prior.map((p) => Math.round(p * 1e6) / 1e6));
    // Forecast + no reports is still low confidence because effective evidence W is 0.
    expect(cell.confidence).toBe(Math.round(expected.confidence * 1000) / 1000);
    expect(cell.level).toBe("low");
  });

  it("treats a stored forecast with zero samples as unavailable", async () => {
    const { repo, getFog } = setup();
    repo.forecast = { fetchedAtMs: NOW, provider: "open-meteo", samples: [] };
    const fog = await fetchFog(getFog);
    expect(fog.forecast.available).toBe(false);
    expect(fog.forecast.fetchedAtMs).toBeNull();
    expect(fog.cells.every((cell) => !cell.forecastUsed && cell.forecastM === null)).toBe(true);
  });
});

describe("GET /v1/fog - report evidence and dataset isolation", () => {
  it("reflects a submitted LIVE report in nearby cells and isolates SIM reports", async () => {
    const { repo, submit, getFog } = setup();
    repo.forecast = SAMPLE_FORECAST;

    const submitted = await submit(
      jsonEvent(
        genericReportBody({
          lat: CENTER_CELL.center.lat,
          lon: CENTER_CELL.center.lon,
          accuracyM: 12,
          genericBand: 2, // [100, 200) m
        }),
      ),
    );
    expect(submitted.statusCode).toBe(201);
    const liveId = parseResponseBody<{ id: string }>(submitted).id;

    const simReport: FusionReport = {
      id: "sim-report-0001",
      lat: CORNER_CELL.center.lat,
      lon: CORNER_CELL.center.lon,
      accuracyM: 8,
      mode: "generic",
      minM: 0,
      maxM: 50,
      observedAtMs: NOW - 15 * 60 * 1000,
      source: "SIM",
    };
    await repo.putReport(
      {
        ...simReport,
        deviceHash: "sim-device-hash",
        receivedAtMs: NOW - 15 * 60 * 1000,
      },
      Math.floor((NOW + 3 * 3600 * 1000) / 1000),
    );

    const live = await fetchFog(getFog);
    expect(live.source).toBe("LIVE");
    const liveCenter = live.cells[300] as FogCell;
    expect(liveCenter.reportCount).toBe(1);
    expect(liveCenter.topReports).toHaveLength(1);
    expect(liveCenter.topReports[0]).toMatchObject({
      id: liveId,
      source: "LIVE",
      mode: "generic",
      minM: 100,
      maxM: 200,
      accuracyM: 12,
    });
    expect(liveCenter.topReports[0]?.distanceM).toBeLessThanOrEqual(10);
    expect(liveCenter.topReports[0]?.ageMin).toBe(0);
    expect(liveCenter.topReports[0]?.weight).toBeCloseTo(0.6, 2);
    expect(liveCenter.posterior).not.toEqual(liveCenter.prior);
    expect(liveCenter.medianM).toBeGreaterThanOrEqual(100);
    // Report band 100-200 m dominates the prior, but prior tail mass can pull the median above 200 m.
    expect(liveCenter.medianM).toBeLessThanOrEqual(300);
    expect(liveCenter.medianM).toBeLessThan((live.cells[0] as FogCell).medianM);

    // The SIM report at the SW corner is outside the 5 km range of the centre cell.
    expect(live.cells[0]?.reportCount).toBe(0);
    expect((live.cells[0] as FogCell).posterior).toEqual((live.cells[0] as FogCell).prior);

    // SIM view sees only the simulated report.
    const sim = await fetchFog(getFog, "SIM");
    expect(sim.source).toBe("SIM");
    const simCorner = sim.cells[0] as FogCell;
    expect(simCorner.reportCount).toBe(1);
    expect(simCorner.topReports[0]).toMatchObject({
      id: "sim-report-0001",
      source: "SIM",
      minM: 0,
      maxM: 50,
    });
    expect(simCorner.posterior).not.toEqual(simCorner.prior);
    expect(simCorner.medianM).toBeLessThan((sim.cells[300] as FogCell).medianM);
    expect(sim.cells[300]?.reportCount).toBe(0);
    expect(sim.cells[300]?.topReports).toEqual([]);
    // Forecast is shared by both datasets.
    expect(sim.forecast.available).toBe(true);
  });

  it("matches core fusion output for a cell with a report and forecast", async () => {
    const repo = new InMemoryFogRepository();
    repo.forecast = SAMPLE_FORECAST;
    const submit = createSubmitReportHandler({ repo, now: () => NOW, deviceSalt: SALT });
    const reports = [
      {
        deviceId: "device-core-match",
        lat: CENTER_CELL.center.lat,
        lon: CENTER_CELL.center.lon,
        accuracyM: 15,
        mode: "generic",
        genericBand: 3, // [200, 500)
      },
      {
        deviceId: "device-core-match-2",
        lat: CENTER_CELL.center.lat + 0.001,
        lon: CENTER_CELL.center.lon - 0.001,
        accuracyM: 150, // low-accuracy penalty
        mode: "generic",
        genericBand: 3,
      },
    ];
    for (const report of reports) {
      expect((await submit(jsonEvent(report))).statusCode).toBe(201);
    }
    const fusionReports: FusionReport[] = [...repo.reports.values()].map(({ report }) => ({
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
    const expected = fuseCell({
      cell: CENTER_CELL.center,
      nowMs: NOW,
      forecastVisibilityM: 320,
      reports: fusionReports,
    });
    const fog = await fetchFog(createGetFogHandler({ repo, now: () => NOW }));
    const cell = fog.cells[300] as FogCell;
    expect(cell.reportCount).toBe(expected.reportCount);
    expect(cell.medianM).toBe(Math.round(expected.medianM));
    expect(cell.p10M).toBe(Math.round(expected.p10M));
    expect(cell.p90M).toBe(Math.round(expected.p90M));
    expect(cell.confidence).toBe(Math.round(expected.confidence * 1000) / 1000);
    expect(cell.level).toBe(expected.level);
    expect(cell.category).toBe(expected.category);
    expect(cell.topReports).toHaveLength(2);
    expect(cell.posterior).toEqual(expected.posterior.map((p) => Math.round(p * 1e6) / 1e6));
  });

  it("ignores stored reports at or beyond the 3-hour age window", async () => {
    const { repo, getFog } = setup();
    const boundary = REPORT_MAX_AGE_MIN * MS_PER_MINUTE;
    const observedTimes = [NOW - boundary, NOW - boundary - 60_000, NOW - boundary + 60_000];
    for (const [index, observedAtMs] of observedTimes.entries()) {
      await repo.putReport(
        {
          id: `age-report-${index}`,
          lat: CENTER_CELL.center.lat,
          lon: CENTER_CELL.center.lon,
          accuracyM: 10,
          mode: "generic",
          minM: 100,
          maxM: 200,
          observedAtMs,
          source: "LIVE",
          deviceHash: "hash",
          receivedAtMs: observedAtMs,
        },
        Math.floor((observedAtMs + boundary) / 1000),
      );
    }
    const fog = await fetchFog(getFog);
    const cell = fog.cells[300] as FogCell;
    // Only the report 1 minute inside the window is eligible.
    expect(cell.reportCount).toBe(1);
    expect(cell.topReports[0]?.id).toBe("age-report-2");
    expect(cell.latestReportAgeMin).toBeCloseTo(179, 1);
  });
});

describe("GET /v1/fog - query and error handling", () => {
  it("rejects an unknown source value", async () => {
    const { getFog } = setup();
    for (const source of ["ALL", "live", "UNKNOWN", "LIVE,SIM"]) {
      const response = await getFog({ queryStringParameters: { source } });
      expect(response.statusCode).toBe(400);
      expect(parseResponseBody<ApiErrorBody>(response).error.code).toBe("INVALID_SOURCE");
    }
  });

  it("returns a clean 500 when the repository fails", async () => {
    const repo = new InMemoryFogRepository();
    repo.listReportsSince = async () => {
      throw new Error("DynamoDB unavailable");
    };
    const originalError = console.error;
    const logged: string[] = [];
    console.error = (...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    };
    try {
      const getFog = createGetFogHandler({ repo, now: () => NOW });
      const response = await getFog({});
      expect(response.statusCode).toBe(500);
      expect(parseResponseBody<ApiErrorBody>(response).error.code).toBe("INTERNAL_ERROR");
      expect(logged).toHaveLength(1);
    } finally {
      console.error = originalError;
    }
  });
});
