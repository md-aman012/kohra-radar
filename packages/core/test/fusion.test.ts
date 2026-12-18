import { describe, expect, it } from "vitest";
import {
  CATEGORY_THRESHOLDS_M,
  CONFIDENCE_FULL_EVIDENCE_W,
  CONFIDENCE_HIGH_MIN,
  CONFIDENCE_MEDIUM_MIN,
  FUSION_BIN_COUNT,
  FUSION_BIN_EDGES,
  FUSION_BIN_EDGE_COUNT,
  FUSION_MAX_VIS_M,
  FUSION_MIN_VIS_M,
  LIKELIHOOD_EPS,
  MS_PER_MINUTE,
  NO_FORECAST_CONFIDENCE_CAP,
  binOverlapFraction,
  buildBinEdges,
  categoryForVisibility,
  computeConfidence,
  computePrior,
  computeReportWeight,
  confidenceLevel,
  fuseCell,
  lognormalCdf,
  normalCdf,
  quantileFromPosterior,
  reportAgeMin,
  type FusionReport,
  type FusionResult,
  type LatLon,
} from "../src/index.js";

const NOW = 1_800_000_000_000;
const CELL: LatLon = { lat: 25.61, lon: 85.14 };
const METRES_PER_DEG_LAT = (6371000 * Math.PI) / 180;
const FORECAST_M = 350;

function northOfCell(meters: number): LatLon {
  return { lat: CELL.lat + meters / METRES_PER_DEG_LAT, lon: CELL.lon };
}

let reportSeq = 0;

function makeReport(overrides: Partial<FusionReport> = {}): FusionReport {
  reportSeq += 1;
  return {
    id: `report-${reportSeq}`,
    lat: CELL.lat,
    lon: CELL.lon,
    accuracyM: 20,
    mode: "landmark",
    minM: 300,
    maxM: 400,
    observedAtMs: NOW - 10 * MS_PER_MINUTE,
    source: "SIM",
    ...overrides,
  };
}

/** Five independent, fresh, consistent reports saying "farthest visible landmark is 300-400 m". */
function consistentReports(): FusionReport[] {
  const offsets = [0, 50, 100, 150, 200];
  const agesMin = [3, 6, 9, 12, 15];
  return offsets.map((offset, i) =>
    makeReport({
      id: `consistent-${i + 1}`,
      ...northOfCell(offset),
      minM: 300,
      maxM: 400,
      observedAtMs: NOW - agesMin[i]! * MS_PER_MINUTE,
      accuracyM: 25,
      mode: "landmark",
    }),
  );
}

function outlierReport(): FusionReport {
  return makeReport({
    id: "outlier-1",
    ...northOfCell(120),
    minM: 1200,
    maxM: 2000,
    observedAtMs: NOW - 5 * MS_PER_MINUTE,
    accuracyM: 20,
    mode: "landmark",
  });
}

function fuse(
  reports: FusionReport[],
  forecastVisibilityM: number | null = FORECAST_M,
): FusionResult {
  return fuseCell({ cell: CELL, nowMs: NOW, forecastVisibilityM, reports });
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function posteriorMassBetween(result: FusionResult, lowM: number, highM: number): number {
  let mass = 0;
  for (let k = 0; k < result.posterior.length; k++) {
    const lower = result.binEdgesM[k]!;
    const upper = result.binEdgesM[k + 1]!;
    if (lower >= lowM && upper <= highM) mass += result.posterior[k]!;
  }
  return mass;
}

function expectArraysClose(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 12));
}

/** Several generic-band reports spread near the cell, agreeing on [minM, maxM). */
function genericConsistentReports(minM: number, maxM: number | null): FusionReport[] {
  return [0, 40, 80, 120, 160].map((offset, i) =>
    makeReport({
      id: `generic-${minM}-${i + 1}`,
      ...northOfCell(offset),
      mode: "generic",
      minM,
      maxM,
      observedAtMs: NOW - i * MS_PER_MINUTE,
      accuracyM: 20,
    }),
  );
}

describe("normal and lognormal CDF", () => {
  it("matches known values", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7);
    expect(normalCdf(1.959963984540054)).toBeCloseTo(0.975, 6);
    expect(normalCdf(-1.959963984540054)).toBeCloseTo(0.025, 6);
    expect(lognormalCdf(100, 100, 1)).toBeCloseTo(0.5, 7);
    expect(lognormalCdf(0, 100, 1)).toBe(0);
    expect(lognormalCdf(-5, 100, 1)).toBe(0);
  });

  it("is monotonic", () => {
    let previous = 0;
    for (const x of [1, 5, 20, 100, 500, 5000, 50000]) {
      const value = lognormalCdf(x, 300, 1);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });
});

describe("bins", () => {
  it("has K=28 log-spaced edges from 20 m to 12,000 m (27 bins)", () => {
    const edges = buildBinEdges();
    expect(edges).toHaveLength(FUSION_BIN_EDGE_COUNT);
    expect(edges).toHaveLength(28);
    expect(FUSION_BIN_COUNT).toBe(27);
    expect(edges[0]).toBe(FUSION_MIN_VIS_M);
    expect(edges[27]).toBe(FUSION_MAX_VIS_M);
    expect(FUSION_BIN_EDGES).toEqual(edges);

    const ratios = edges.slice(1).map((edge, i) => edge / edges[i]!);
    for (const ratio of ratios) {
      expect(ratio).toBeCloseTo(ratios[0]!, 10);
    }
    for (let i = 1; i < edges.length; i++) {
      expect(edges[i]!).toBeGreaterThan(edges[i - 1]!);
    }
  });
});

describe("prior", () => {
  it("is log-uniform with no forecast", () => {
    const prior = computePrior(null);
    expect(prior).toHaveLength(FUSION_BIN_COUNT);
    for (const p of prior) expect(p).toBeCloseTo(1 / FUSION_BIN_COUNT, 15);
    expect(sum(prior)).toBeCloseTo(1, 12);
  });

  it("mixes 0.9 lognormal(forecast, sigma_ln=1) + 0.1 uniform and sums to 1", () => {
    const prior = computePrior(350);
    expect(prior).toHaveLength(FUSION_BIN_COUNT);
    expect(sum(prior)).toBeCloseTo(1, 12);
    for (const p of prior) expect(p).toBeGreaterThan(0);

    // Every bin keeps at least its 10% uniform share.
    for (const p of prior) expect(p).toBeGreaterThanOrEqual(0.1 / FUSION_BIN_COUNT - 1e-12);

    // Median of the prior sits close to the forecast value (the 10% uniform hedge pulls it up).
    const median = quantileFromPosterior(FUSION_BIN_EDGES, prior, 0.5);
    expect(median).toBeGreaterThan(300);
    expect(median).toBeLessThan(380);

    // Most lognormal mass sits within a factor of e of the forecast.
    const centralMass = sum(
      prior.filter((_, k) => {
        const upper = FUSION_BIN_EDGES[k + 1]!;
        const lower = FUSION_BIN_EDGES[k]!;
        return upper > 350 / Math.E && lower < 350 * Math.E;
      }),
    );
    expect(centralMass).toBeGreaterThan(0.6);
  });

  it("ignores invalid forecasts and falls back to uniform", () => {
    for (const bad of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(computePrior(bad)).toEqual(computePrior(null));
    }
  });
});

describe("interval/bin overlap", () => {
  it("is 1 for a bin fully covered and 0 for a disjoint bin", () => {
    expect(binOverlapFraction(0, Infinity, 20, 25.3)).toBe(1);
    expect(binOverlapFraction(30, 100, 20, 25.3)).toBe(0);
    expect(binOverlapFraction(0, 10, 20, 25.3)).toBe(0);
    expect(binOverlapFraction(0, 20, 20, 25.3)).toBe(0);
  });

  it("measures coverage as a fraction of the bin's log-width", () => {
    const fraction = binOverlapFraction(0, 22, 20, 25.3);
    expect(fraction).toBeCloseTo(Math.log10(22 / 20) / Math.log10(25.3 / 20), 12);
    expect(fraction).toBeGreaterThan(0);
    expect(fraction).toBeLessThan(1);

    const upper = binOverlapFraction(24, Infinity, 20, 25.3);
    expect(upper).toBeCloseTo(Math.log10(25.3 / 24) / Math.log10(25.3 / 20), 12);
  });

  it("treats zero-width and reversed intervals as empty", () => {
    expect(binOverlapFraction(0, 0, 20, 25.3)).toBe(0);
    expect(binOverlapFraction(22, 22, 20, 25.3)).toBe(0);
    expect(binOverlapFraction(25, 22, 20, 25.3)).toBe(0);
    expect(binOverlapFraction(Number.NaN, 100, 20, 25.3)).toBe(0);
  });
});

describe("report weights", () => {
  const base = makeReport({
    id: "weight-base",
    observedAtMs: NOW,
    accuracyM: 20,
    mode: "landmark",
  });

  it("is 1 for a fresh, accurate landmark report at the cell centre", () => {
    expect(computeReportWeight(base, CELL, NOW)).toBeCloseTo(1, 12);
  });

  it("applies the 45-minute exponential decay", () => {
    expect(
      computeReportWeight({ ...base, observedAtMs: NOW - 45 * MS_PER_MINUTE }, CELL, NOW),
    ).toBeCloseTo(Math.exp(-1), 12);
    expect(
      computeReportWeight({ ...base, observedAtMs: NOW - 90 * MS_PER_MINUTE }, CELL, NOW),
    ).toBeCloseTo(Math.exp(-2), 12);
  });

  it("clamps future timestamps to age 0", () => {
    expect(reportAgeMin(NOW + 30 * MS_PER_MINUTE, NOW)).toBe(0);
    expect(
      computeReportWeight({ ...base, observedAtMs: NOW + 30 * MS_PER_MINUTE }, CELL, NOW),
    ).toBeCloseTo(1, 12);
  });

  it("applies the 1.5 km Gaussian spatial kernel", () => {
    const reportAt1500 = { ...base, ...northOfCell(1500) };
    expect(computeReportWeight(reportAt1500, CELL, NOW)).toBeCloseTo(Math.exp(-0.5), 9);
    const reportAt3000 = { ...base, ...northOfCell(3000) };
    expect(computeReportWeight(reportAt3000, CELL, NOW)).toBeCloseTo(Math.exp(-2), 9);
  });

  it("uses reliability 0.6 for generic reports and 0.7 for low-accuracy fixes", () => {
    expect(computeReportWeight({ ...base, mode: "generic" }, CELL, NOW)).toBeCloseTo(0.6, 12);
    expect(computeReportWeight({ ...base, accuracyM: 100 }, CELL, NOW)).toBeCloseTo(1, 12);
    expect(computeReportWeight({ ...base, accuracyM: 101 }, CELL, NOW)).toBeCloseTo(0.7, 12);
    expect(
      computeReportWeight({ ...base, mode: "generic", accuracyM: 150 }, CELL, NOW),
    ).toBeCloseTo(0.6 * 0.7, 12);
  });

  it("drops reports older than 3 hours or farther than 5 km from fusion", () => {
    const oldEnough = fuse([{ ...base, observedAtMs: NOW - 180 * MS_PER_MINUTE }]);
    expect(oldEnough.reportCount).toBe(0);
    expect(oldEnough.effectiveW).toBe(0);
    expect(oldEnough.posterior).toEqual(oldEnough.prior);

    const justInside = fuse([{ ...base, observedAtMs: NOW - 179 * MS_PER_MINUTE }]);
    expect(justInside.reportCount).toBe(1);
    expect(justInside.effectiveW).toBeLessThan(0.03);

    const outsideRange = fuse([{ ...base, ...northOfCell(5010) }]);
    expect(outsideRange.reportCount).toBe(0);
    expect(outsideRange.posterior).toEqual(outsideRange.prior);

    const insideRange = fuse([{ ...base, ...northOfCell(4990) }]);
    expect(insideRange.reportCount).toBe(1);
    expect(insideRange.effectiveW).toBeGreaterThan(0);
    expect(insideRange.effectiveW).toBeLessThan(0.01);
  });
});

describe("fusion: no evidence", () => {
  it("returns a posterior equal to the prior with no reports", () => {
    const result = fuse([]);
    expect(result.posterior).toEqual(result.prior);
    expect(result.forecastUsed).toBe(true);
    expect(result.forecastM).toBe(FORECAST_M);
    expect(result.reportCount).toBe(0);
    expect(result.effectiveW).toBe(0);
    expect(result.latestReportAgeMin).toBeNull();
    expect(result.nearestReportDistanceM).toBeNull();
    expect(result.topReports).toEqual([]);
    expect(result.confidence).toBeLessThan(CONFIDENCE_MEDIUM_MIN);
    expect(result.level).toBe("low");
    expect(result.medianM).toBeGreaterThan(300);
    expect(result.medianM).toBeLessThan(380);
  });

  it("uses a uniform prior and forced low confidence without a forecast", () => {
    const result = fuse([], null);
    expect(result.forecastUsed).toBe(false);
    expect(result.forecastM).toBeNull();
    expect(result.posterior).toEqual(result.prior);
    for (const p of result.posterior) expect(p).toBeCloseTo(1 / FUSION_BIN_COUNT, 15);
    expect(result.confidence).toBeLessThanOrEqual(NO_FORECAST_CONFIDENCE_CAP);
    expect(result.confidence).toBeLessThan(CONFIDENCE_MEDIUM_MIN);
    expect(result.level).toBe("low");
    expect(result.medianM).toBeCloseTo(Math.sqrt(FUSION_MIN_VIS_M * FUSION_MAX_VIS_M), 2);
  });
});

describe("fusion: consistent evidence", () => {
  it("narrows the interval toward the reports and raises confidence", () => {
    const priorOnly = fuse([]);
    const result = fuse(consistentReports());

    const priorP10 = quantileFromPosterior(FUSION_BIN_EDGES, priorOnly.prior, 0.1);
    const priorP90 = quantileFromPosterior(FUSION_BIN_EDGES, priorOnly.prior, 0.9);
    const priorRatio = priorP90 / priorP10;
    const posteriorRatio = result.p90M / result.p10M;

    expect(posteriorRatio).toBeLessThan(priorRatio / 3);
    expect(result.p90M - result.p10M).toBeLessThan((priorP90 - priorP10) / 3);
    expect(result.medianM).toBeGreaterThan(300);
    expect(result.medianM).toBeLessThan(400);
    // The 80% interval is computed on the discretised bins, so its tails can extend
    // slightly past the reported interval's exact edges (~287 m to ~422 m).
    expect(result.p10M).toBeGreaterThan(280);
    expect(result.p90M).toBeLessThan(440);

    expect(result.reportCount).toBe(5);
    expect(result.effectiveW).toBeGreaterThan(3.5);
    expect(result.effectiveW).toBeLessThan(5);
    expect(result.confidence).toBeGreaterThan(CONFIDENCE_HIGH_MIN);
    expect(result.level).toBe("high");
    expect(result.category).toBe("moderate");
    expect(result.latestReportAgeMin).toBeCloseTo(3, 6);
    expect(result.nearestReportDistanceM).toBeCloseTo(0, 3);
    expect(result.forecastUsed).toBe(true);
    expect(result.topReports).toHaveLength(5);
  });

  it("forces low confidence when there is no forecast even with strong reports", () => {
    const noForecast = fuse(consistentReports(), null);
    const withForecast = fuse(consistentReports());
    expect(noForecast.confidence).toBeLessThanOrEqual(NO_FORECAST_CONFIDENCE_CAP);
    expect(noForecast.level).toBe("low");
    expect(noForecast.p90M / noForecast.p10M).toBeLessThan(1.6);
    expect(withForecast.confidence).toBeGreaterThan(CONFIDENCE_HIGH_MIN);
    expect(withForecast.level).toBe("high");
  });

  it("orders topReports by weight and keeps only the top 5", () => {
    const reports = consistentReports();
    // Add a sixth, older, generic, low-accuracy report: still eligible but lowest weight.
    reports.push(
      makeReport({
        id: "weak-6",
        ...northOfCell(400),
        mode: "generic",
        accuracyM: 250,
        observedAtMs: NOW - 100 * MS_PER_MINUTE,
      }),
    );
    const result = fuse(reports);
    expect(result.reportCount).toBe(6);
    expect(result.topReports).toHaveLength(5);
    expect(result.topReports.map((r) => r.id)).not.toContain("weak-6");
    for (let i = 1; i < result.topReports.length; i++) {
      expect(result.topReports[i - 1]!.weight).toBeGreaterThanOrEqual(result.topReports[i]!.weight);
    }
    expect(result.effectiveW).toBeCloseTo(
      sum(reports.map((r) => computeReportWeight(r, CELL, NOW))),
      9,
    );
    const first = result.topReports[0]!;
    expect(first.maxM).toBe(400);
    expect(first.mode).toBe("landmark");
    expect(first.source).toBe("SIM");
  });
});

describe("fusion: robustness", () => {
  it("does not let one contradicting outlier flip the result", () => {
    const consistentOnly = fuse(consistentReports());
    const withOutlier = fuse([...consistentReports(), outlierReport()]);

    expect(withOutlier.medianM).toBeGreaterThan(300);
    expect(withOutlier.medianM).toBeLessThan(400);
    expect(Math.abs(withOutlier.medianM - consistentOnly.medianM)).toBeLessThan(15);
    expect(withOutlier.p10M).toBeGreaterThan(280);
    expect(withOutlier.p90M).toBeLessThan(440);

    // The outlier's preferred high range stays negligible.
    expect(posteriorMassBetween(withOutlier, 1000, 2000)).toBeLessThan(0.02);
    expect(withOutlier.reportCount).toBe(6);
    expect(withOutlier.effectiveW).toBeGreaterThan(consistentOnly.effectiveW);
    expect(withOutlier.confidence).toBeGreaterThan(CONFIDENCE_HIGH_MIN);
    expect(withOutlier.level).toBe("high");
  });

  it("never lets a single report fully veto any bin (likelihood floor eps)", () => {
    const result = fuse([makeReport({ id: "single", observedAtMs: NOW, accuracyM: 20 })]);
    for (const p of result.posterior) expect(p).toBeGreaterThan(0);
    // A fully inconsistent bin keeps at least eps^1 relative weight vs a consistent bin.
    // The consistent interval [300, 400) overlaps bins [270.6, 342.9) and [342.9, 434.6).
    const insider = posteriorMassBetween(result, 270, 435);
    expect(insider).toBeGreaterThan(0);
    expect(sum(result.posterior)).toBeCloseTo(1, 12);

    const weight = 1;
    const zeroOverlap = 1 - weight + weight * (LIKELIHOOD_EPS + (1 - LIKELIHOOD_EPS) * 0);
    expect(zeroOverlap).toBeCloseTo(LIKELIHOOD_EPS, 12);
  });

  it("decays old reports: aged evidence barely moves the prior", () => {
    const fresh = fuse([
      makeReport({ id: "fresh", observedAtMs: NOW, accuracyM: 20, minM: 300, maxM: 400 }),
    ]);
    const old = fuse([
      makeReport({
        id: "old",
        observedAtMs: NOW - 175 * MS_PER_MINUTE,
        accuracyM: 20,
        minM: 300,
        maxM: 400,
      }),
    ]);
    const priorOnly = fuse([]);

    expect(fresh.reportCount).toBe(1);
    expect(old.reportCount).toBe(1);
    expect(old.effectiveW).toBeLessThan(fresh.effectiveW * 0.05);
    expect(Math.exp(-175 / 45)).toBeCloseTo(0.0205, 4);

    const tvFresh = 0.5 * sum(fresh.posterior.map((p, k) => Math.abs(p - fresh.prior[k]!)));
    const tvOld = 0.5 * sum(old.posterior.map((p, k) => Math.abs(p - old.prior[k]!)));
    expect(tvFresh).toBeGreaterThan(0.5);
    expect(tvOld).toBeLessThan(0.02);

    expect(old.p10M / priorOnly.p10M).toBeCloseTo(1, 1);
    expect(old.p90M / priorOnly.p90M).toBeCloseTo(1, 1);
    expect(fresh.p90M / fresh.p10M).toBeLessThan(old.p90M / old.p10M);
  });

  it("posterior sums to 1 across all scenario types", () => {
    const scenarios: FusionReport[][] = [
      [],
      consistentReports(),
      [...consistentReports(), outlierReport()],
      [makeReport({ minM: 1500, maxM: null, observedAtMs: NOW, accuracyM: 20 })],
      [makeReport({ minM: 0, maxM: 0, observedAtMs: NOW, accuracyM: 20 })],
      [makeReport({ minM: 0, maxM: 50, mode: "generic", observedAtMs: NOW, accuracyM: 150 })],
      [makeReport({ minM: 2000, maxM: null, mode: "generic", observedAtMs: NOW, accuracyM: 20 })],
      [
        makeReport({ minM: 1500, maxM: null, observedAtMs: NOW, accuracyM: 20 }),
        makeReport({
          minM: 100,
          maxM: 200,
          ...northOfCell(3000),
          observedAtMs: NOW - 100 * MS_PER_MINUTE,
        }),
      ],
    ];
    for (const forecast of [FORECAST_M, null]) {
      for (const reports of scenarios) {
        const result = fuse(reports, forecast);
        expect(result.posterior).toHaveLength(FUSION_BIN_COUNT);
        expect(sum(result.posterior)).toBeCloseTo(1, 12);
        expect(sum(result.prior)).toBeCloseTo(1, 12);
        for (const p of result.posterior) {
          expect(Number.isFinite(p)).toBe(true);
          expect(p).toBeGreaterThanOrEqual(0);
          expect(p).toBeLessThanOrEqual(1);
        }
        expect(Number.isFinite(result.medianM)).toBe(true);
        expect(result.p10M).toBeGreaterThanOrEqual(FUSION_MIN_VIS_M);
        expect(result.p90M).toBeLessThanOrEqual(FUSION_MAX_VIS_M);
        expect(result.p10M).toBeLessThanOrEqual(result.medianM);
        expect(result.medianM).toBeLessThanOrEqual(result.p90M);
      }
    }
  });
});

describe("fusion: unbounded and zero intervals", () => {
  it("handles unbounded [a, null] intervals", () => {
    const noForecastUniform = fuse(
      [makeReport({ id: "unbounded", minM: 1500, maxM: null, observedAtMs: NOW, accuracyM: 20 })],
      null,
    );
    expect(noForecastUniform.medianM).toBeGreaterThan(1500);
    expect(sum(noForecastUniform.posterior)).toBeCloseTo(1, 12);
    expect(posteriorMassBetween(noForecastUniform, 1500, 12000)).toBeGreaterThan(0.8);

    const withForecast = fuse(
      [makeReport({ id: "unbounded2", minM: 1500, maxM: null, observedAtMs: NOW, accuracyM: 20 })],
      FORECAST_M,
    );
    expect(sum(withForecast.posterior)).toBeCloseTo(1, 12);
    expect(Number.isFinite(withForecast.medianM)).toBe(true);
    expect(withForecast.medianM).toBeGreaterThanOrEqual(FUSION_MIN_VIS_M);
    expect(withForecast.medianM).toBeLessThanOrEqual(FUSION_MAX_VIS_M);
  });

  it("handles [0, b) generic bands and the unbounded top band", () => {
    const dense = fuse(genericConsistentReports(0, 50), null);
    expect(dense.medianM).toBeLessThan(50);
    expect(dense.medianM).toBeGreaterThanOrEqual(20);
    expect(dense.category).toBe("very_dense");
    expect(sum(dense.posterior)).toBeCloseTo(1, 12);

    const clear = fuse(genericConsistentReports(2000, null), null);
    expect(clear.medianM).toBeGreaterThan(2000);
    expect(clear.category).toBe("clear");
    expect(sum(clear.posterior)).toBeCloseTo(1, 12);

    // A single generic report (reliability 0.6) moves the estimate but need not flip the median.
    const singleDense = fuse(genericConsistentReports(0, 50).slice(0, 1), null);
    expect(singleDense.medianM).toBeLessThan(490);
    expect(sum(singleDense.posterior)).toBeCloseTo(1, 12);
  });

  it("leaves the posterior equal to the prior for zero-width intervals", () => {
    for (const [minM, maxM] of [
      [0, 0],
      [200, 200],
      [350, 350],
    ] as Array<[number, number]>) {
      const result = fuse([makeReport({ minM, maxM, observedAtMs: NOW, accuracyM: 20 })]);
      expect(result.reportCount).toBe(1);
      expectArraysClose(result.posterior, result.prior);
      expect(result.medianM).toBeCloseTo(fuse([]).medianM, 12);
    }
  });

  it("filters out [0, 10) intervals that fall entirely below the bin domain", () => {
    const result = fuse([makeReport({ minM: 0, maxM: 10, observedAtMs: NOW, accuracyM: 20 })]);
    expect(result.reportCount).toBe(1);
    expectArraysClose(result.posterior, result.prior);
  });
});

describe("quantiles", () => {
  it("are monotonic for prior and posterior", () => {
    const prior = computePrior(FORECAST_M);
    const result = fuse([...consistentReports(), outlierReport()]);
    for (const probs of [prior, result.posterior]) {
      let previous = 0;
      for (let q = 0; q <= 1.0000001; q += 0.05) {
        const value = quantileFromPosterior(FUSION_BIN_EDGES, probs, Math.min(1, q));
        expect(value).toBeGreaterThanOrEqual(previous - 1e-9);
        previous = value;
      }
      expect(quantileFromPosterior(FUSION_BIN_EDGES, probs, 0)).toBe(FUSION_MIN_VIS_M);
      expect(quantileFromPosterior(FUSION_BIN_EDGES, probs, 1)).toBe(FUSION_MAX_VIS_M);
    }
  });

  it("interpolates the uniform-prior median on a log scale", () => {
    const uniform = new Array<number>(FUSION_BIN_COUNT).fill(1 / FUSION_BIN_COUNT);
    expect(quantileFromPosterior(FUSION_BIN_EDGES, uniform, 0.5)).toBeCloseTo(
      Math.sqrt(FUSION_MIN_VIS_M * FUSION_MAX_VIS_M),
      2,
    );
  });

  it("returns the bin edges for extreme quantiles and handles zero-probability bins", () => {
    const probs = new Array<number>(FUSION_BIN_COUNT).fill(0);
    probs[10] = 1;
    const lower = FUSION_BIN_EDGES[10]!;
    const upper = FUSION_BIN_EDGES[11]!;
    expect(quantileFromPosterior(FUSION_BIN_EDGES, probs, 0)).toBeCloseTo(lower, 9);
    expect(quantileFromPosterior(FUSION_BIN_EDGES, probs, 0.5)).toBeCloseTo(
      Math.sqrt(lower * upper),
      9,
    );
    expect(quantileFromPosterior(FUSION_BIN_EDGES, probs, 1)).toBeCloseTo(upper, 9);
  });
});

describe("confidence", () => {
  it("follows the spread x evidence formula", () => {
    // ratio 4 => log10(4)=0.60206 => spread 0.69897; W=0 => evidence 0.5
    expect(computeConfidence(100, 400, 0, true)).toBeCloseTo((1 - Math.log10(4) / 2) * 0.5, 12);
    // ratio 1, full evidence => 1
    expect(computeConfidence(100, 100, 3, true)).toBeCloseTo(1, 12);
    // ratio 100 => spread 0
    expect(computeConfidence(100, 10000, 3, true)).toBeCloseTo(0, 12);
    // ratio 0.5 (defensive) clamps at 1
    expect(computeConfidence(100, 50, 3, true)).toBeCloseTo(1, 12);
  });

  it("saturates evidence at W = 3", () => {
    expect(computeConfidence(100, 400, CONFIDENCE_FULL_EVIDENCE_W, true)).toBeCloseTo(
      computeConfidence(100, 400, 99, true),
      12,
    );
    expect(computeConfidence(100, 400, 1.5, true)).toBeCloseTo(
      (1 - Math.log10(4) / 2) * (0.5 + 0.5 * 0.5),
      12,
    );
  });

  it("caps confidence below medium when no forecast is available", () => {
    expect(computeConfidence(100, 100, 100, false)).toBeCloseTo(NO_FORECAST_CONFIDENCE_CAP, 12);
    expect(computeConfidence(100, 100, 100, false)).toBeLessThan(CONFIDENCE_MEDIUM_MIN);
    expect(computeConfidence(100, 10000, 0, false)).toBeCloseTo(0, 12);
  });

  it("maps confidence to levels at the documented thresholds", () => {
    expect(confidenceLevel(CONFIDENCE_HIGH_MIN)).toBe("high");
    expect(confidenceLevel(CONFIDENCE_HIGH_MIN - 0.0001)).toBe("medium");
    expect(confidenceLevel(CONFIDENCE_MEDIUM_MIN)).toBe("medium");
    expect(confidenceLevel(CONFIDENCE_MEDIUM_MIN - 0.0001)).toBe("low");
    expect(confidenceLevel(NO_FORECAST_CONFIDENCE_CAP)).toBe("low");
    expect(confidenceLevel(0)).toBe("low");
    expect(confidenceLevel(1)).toBe("high");
  });
});

describe("IMD-style categories", () => {
  it("uses the documented boundaries", () => {
    expect(CATEGORY_THRESHOLDS_M).toEqual({
      veryDenseUpper: 50,
      denseUpper: 200,
      moderateUpper: 500,
      shallowUpper: 1000,
      mistUpper: 4000,
    });
    expect(categoryForVisibility(20)).toBe("very_dense");
    expect(categoryForVisibility(49.999)).toBe("very_dense");
    expect(categoryForVisibility(50)).toBe("dense");
    expect(categoryForVisibility(199.999)).toBe("dense");
    expect(categoryForVisibility(200)).toBe("moderate");
    expect(categoryForVisibility(499.999)).toBe("moderate");
    expect(categoryForVisibility(500)).toBe("shallow");
    expect(categoryForVisibility(999.999)).toBe("shallow");
    expect(categoryForVisibility(1000)).toBe("mist");
    expect(categoryForVisibility(2000)).toBe("mist");
    expect(categoryForVisibility(4000)).toBe("mist");
    expect(categoryForVisibility(4000.001)).toBe("clear");
    expect(categoryForVisibility(12000)).toBe("clear");
  });
});
