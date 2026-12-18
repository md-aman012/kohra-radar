import { describe, expect, it } from "vitest";
import {
  SIMULATION_SCENARIOS,
  evaluateScenario,
  runEvaluation,
  type SimulationScenario,
  type SimulationScenarioId,
} from "../src/index.js";

const NOW = Date.parse("2026-12-18T03:00:00Z");

function scenario(id: SimulationScenarioId): SimulationScenario {
  const found = SIMULATION_SCENARIOS.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`Missing scenario ${id}`);
  return found;
}

describe("evaluateScenario", () => {
  it("reports identical prior and fused metrics when there are no reports", () => {
    const row = evaluateScenario({
      scenario: scenario("dense_centre"),
      reportCount: 0,
      nowMs: NOW,
      reportSeed: 1,
      forecastSeed: 2,
    });

    expect(row.fused).toEqual(row.prior);
    expect(row.prior.log10Mae).toBeGreaterThan(0);
    expect(row.prior.coverage80).toBeGreaterThan(0);
    expect(row.prior.coverage80).toBeLessThanOrEqual(1);
  });

  it("improves on the forecast prior with 120 reports in the dense-centre scenario", () => {
    const row = evaluateScenario({
      scenario: scenario("dense_centre"),
      reportCount: 120,
      nowMs: NOW,
      reportSeed: 11,
      forecastSeed: 1,
    });

    expect(row.fused.log10Mae).toBeLessThan(row.prior.log10Mae);
    expect(row.fused.categoryAccuracy).toBeGreaterThan(row.prior.categoryAccuracy);
    expect(row.fused.coverage80).toBeGreaterThan(0.5);
    expect(row.fused.meanConfidence).toBeGreaterThan(row.prior.meanConfidence);

    for (const metrics of [row.prior, row.fused]) {
      expect(metrics.log10Mae).toBeGreaterThanOrEqual(0);
      expect(metrics.medianRelativeError).toBeGreaterThanOrEqual(0);
      expect(metrics.coverage80).toBeGreaterThanOrEqual(0);
      expect(metrics.coverage80).toBeLessThanOrEqual(1);
      expect(metrics.categoryAccuracy).toBeGreaterThanOrEqual(0);
      expect(metrics.categoryAccuracy).toBeLessThanOrEqual(1);
      expect(metrics.meanConfidence).toBeGreaterThanOrEqual(0);
      expect(metrics.meanConfidence).toBeLessThanOrEqual(1);
    }
  });

  it("rejects invalid report counts", () => {
    expect(() =>
      evaluateScenario({
        scenario: scenario("clear"),
        reportCount: -1,
        nowMs: NOW,
        reportSeed: 1,
        forecastSeed: 2,
      }),
    ).toThrow(RangeError);
  });
});

describe("runEvaluation", () => {
  it("is deterministic and holds the forecast fixed across report counts", () => {
    const input = {
      nowMs: NOW,
      seed: 42,
      scenarios: [scenario("dense_centre")],
      reportCounts: [0, 40],
    };
    const rows = runEvaluation(input);
    const repeated = runEvaluation(input);

    expect(rows).toEqual(repeated);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.prior).toEqual(rows[1]!.prior);
    expect(rows[1]!.fused.log10Mae).toBeLessThanOrEqual(rows[0]!.fused.log10Mae);
  });
});
