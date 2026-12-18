import { describe, expect, it } from "vitest";
import {
  CITY,
  MS_PER_MINUTE,
  fuseCell,
  quantileFromPosterior,
  type FusionReport,
  type FusionResult,
  type LatLon,
} from "../src/index.js";

/**
 * Readable end-to-end scenario for the fusion engine. Run `npm test` in packages/core
 * (or at the repo root) to see the printed table.
 *
 * SIMULATED data only: a fixed clock, one cell in Patna, a forecast prior of 350 m.
 */

const NOW = 1_800_000_000_000; // fixed so the test is deterministic
const METRES_PER_DEG_LAT = (6371000 * Math.PI) / 180;
const CELL: LatLon = { lat: 25.61, lon: 85.14 };
const FORECAST_M = 350;

function northOfCell(meters: number): LatLon {
  return { lat: CELL.lat + meters / METRES_PER_DEG_LAT, lon: CELL.lon };
}

function consistentReports(): FusionReport[] {
  const offsets = [0, 50, 100, 150, 200];
  const agesMin = [3, 6, 9, 12, 15];
  return offsets.map((offset, i) => ({
    id: `consistent-${i + 1}`,
    ...northOfCell(offset),
    accuracyM: 25,
    mode: "landmark" as const,
    minM: 300,
    maxM: 400,
    observedAtMs: NOW - agesMin[i]! * MS_PER_MINUTE,
    source: "SIM" as const,
  }));
}

function outlierReport(): FusionReport {
  return {
    id: "outlier-1",
    ...northOfCell(120),
    accuracyM: 20,
    mode: "landmark",
    minM: 1200,
    maxM: 2000,
    observedAtMs: NOW - 5 * MS_PER_MINUTE,
    source: "SIM",
  };
}

function formatMetres(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(2)} km` : `${Math.round(value)} m`;
}

function runScenario(reports: FusionReport[]): FusionResult {
  return fuseCell({
    cell: CELL,
    nowMs: NOW,
    forecastVisibilityM: FORECAST_M,
    reports,
  });
}

describe("scenario: forecast prior vs fused posterior", () => {
  it("behaves sensibly for 0 reports, 5 consistent reports, and 5 consistent + 1 outlier", () => {
    const scenarios: Array<{ label: string; result: FusionResult }> = [
      { label: "0 reports (prior only)", result: runScenario([]) },
      { label: "5 consistent reports [300, 400) m", result: runScenario(consistentReports()) },
      {
        label: "5 consistent + 1 outlier [1200, 2000) m",
        result: runScenario([...consistentReports(), outlierReport()]),
      },
    ];

    const lines: string[] = [
      "",
      "Kohra Radar fusion scenario (SIMULATED cell in Patna, forecast prior = 350 m, fixed clock)",
      "",
      "| Scenario | Prior median (p10-p90) | Posterior median (p10-p90) | W | Confidence | Level | Reports |",
      "|---|---|---|---|---|---|---|",
    ];

    for (const { label, result } of scenarios) {
      const priorMedian = quantileFromPosterior(result.binEdgesM, result.prior, 0.5);
      const priorP10 = quantileFromPosterior(result.binEdgesM, result.prior, 0.1);
      const priorP90 = quantileFromPosterior(result.binEdgesM, result.prior, 0.9);
      const priorText = `${formatMetres(priorMedian)} (${formatMetres(priorP10)}–${formatMetres(priorP90)})`;
      const posteriorText = `${formatMetres(result.medianM)} (${formatMetres(result.p10M)}–${formatMetres(result.p90M)})`;
      lines.push(
        `| ${label} | ${priorText} | ${posteriorText} | ${result.effectiveW.toFixed(2)} | ${result.confidence.toFixed(2)} | ${result.level} | ${result.reportCount} |`,
      );
    }
    lines.push("");
    console.log(lines.join("\n"));

    const [priorOnly, consistent, withOutlier] = scenarios.map((s) => s.result) as [
      FusionResult,
      FusionResult,
      FusionResult,
    ];

    // 0 reports: posterior is the prior; confidence is low.
    expect(priorOnly.posterior).toEqual(priorOnly.prior);
    expect(priorOnly.level).toBe("low");
    expect(priorOnly.p90M / priorOnly.p10M).toBeGreaterThan(5);

    // 5 consistent reports: sharp, confident, centered on the reported interval.
    expect(consistent.medianM).toBeGreaterThan(300);
    expect(consistent.medianM).toBeLessThan(400);
    expect(consistent.p10M).toBeGreaterThan(280);
    expect(consistent.p90M).toBeLessThan(440);
    expect(consistent.p90M / consistent.p10M).toBeLessThan(priorOnly.p90M / priorOnly.p10M / 3);
    expect(consistent.level).toBe("high");
    expect(consistent.category).toBe("moderate");

    // 1 outlier: the median barely moves and the high outlier range stays negligible.
    expect(withOutlier.medianM).toBeGreaterThan(300);
    expect(withOutlier.medianM).toBeLessThan(400);
    expect(Math.abs(withOutlier.medianM - consistent.medianM)).toBeLessThan(15);
    expect(withOutlier.p10M).toBeGreaterThan(280);
    expect(withOutlier.p90M).toBeLessThan(450);
    expect(withOutlier.level).toBe("high");

    const outlierMass = withOutlier.posterior.reduce((mass, p, k) => {
      const lower = withOutlier.binEdgesM[k]!;
      const upper = withOutlier.binEdgesM[k + 1]!;
      return lower >= 1000 && upper <= 2000 ? mass + p : mass;
    }, 0);
    expect(outlierMass).toBeLessThan(0.02);

    // Sanity: the shared city config is Patna.
    expect(CITY.id).toBe("patna");
  });
});
