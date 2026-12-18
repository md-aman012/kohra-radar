/**
 * Offline synthetic evaluation of the fusion engine.
 *
 * This measures how the Bayesian update behaves when the ground truth is known.
 * It is not a validation against real weather or real human reports.
 * All data is SIMULATED.
 */

import { CITY, EVALUATION_FORECAST_LOG_SIGMA } from "./config.js";
import { buildGrid, interpolateForecastVisibility } from "./geo.js";
import {
  categoryForVisibility,
  computeConfidence,
  fuseCell,
  quantileFromPosterior,
} from "./fusion.js";
import {
  SIMULATION_SCENARIOS,
  createForecastSamples,
  createSimulatedReports,
  visibilityAt,
  type SimulationScenario,
  type SimulationScenarioId,
} from "./simulation.js";

export interface EvaluationMetrics {
  /** Mean absolute error of log10(visibility) over the 576 grid cells. */
  log10Mae: number;
  /** Median relative error |estimate - truth| / truth. */
  medianRelativeError: number;
  /** Share of cells whose truth lies inside the estimate's 10th-90th percentile. */
  coverage80: number;
  /** Share of cells where the IMD-style category matches the truth's category. */
  categoryAccuracy: number;
  /** Mean reported confidence. */
  meanConfidence: number;
}

export interface EvaluationRow {
  scenarioId: SimulationScenarioId;
  scenarioLabel: string;
  reportCount: number;
  prior: EvaluationMetrics;
  fused: EvaluationMetrics;
}

export interface EvaluateScenarioInput {
  scenario: SimulationScenario;
  reportCount: number;
  nowMs: number;
  reportSeed: number;
  forecastSeed: number;
}

export interface RunEvaluationInput {
  nowMs: number;
  seed: number;
  scenarios?: readonly SimulationScenario[];
  reportCounts?: readonly number[];
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] as number;
  return ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

function log10Error(estimateM: number, truthM: number): number {
  return Math.abs(Math.log10(Math.max(1, estimateM)) - Math.log10(Math.max(1, truthM)));
}

function relativeError(estimateM: number, truthM: number): number {
  return Math.abs(estimateM - truthM) / Math.max(1, truthM);
}

/** Evaluate one scenario at one report density against the known synthetic truth. */
export function evaluateScenario(input: EvaluateScenarioInput): EvaluationRow {
  const { scenario, reportCount, nowMs } = input;
  if (!Number.isInteger(reportCount) || reportCount < 0) {
    throw new RangeError("reportCount must be a non-negative integer");
  }

  const reports = createSimulatedReports({
    scenario,
    count: reportCount,
    nowMs,
    seed: input.reportSeed,
  });
  const forecastSamples = createForecastSamples({
    scenario,
    seed: input.forecastSeed,
    gridSize: 3,
    logSigma: EVALUATION_FORECAST_LOG_SIGMA,
  });

  const priorLogErrors: number[] = [];
  const fusedLogErrors: number[] = [];
  const priorRelativeErrors: number[] = [];
  const fusedRelativeErrors: number[] = [];
  const priorCoverage: number[] = [];
  const fusedCoverage: number[] = [];
  const priorCategoryHits: number[] = [];
  const fusedCategoryHits: number[] = [];
  const priorConfidences: number[] = [];
  const fusedConfidences: number[] = [];

  for (const cell of buildGrid(CITY.bbox)) {
    const truthM = visibilityAt(scenario, cell.center);
    const forecastM = interpolateForecastVisibility(forecastSamples, cell.center);
    const result = fuseCell({
      cell: cell.center,
      nowMs,
      forecastVisibilityM: forecastM,
      reports,
    });

    const priorP10 = quantileFromPosterior(result.binEdgesM, result.prior, 0.1);
    const priorMedian = quantileFromPosterior(result.binEdgesM, result.prior, 0.5);
    const priorP90 = quantileFromPosterior(result.binEdgesM, result.prior, 0.9);
    const priorConfidence = computeConfidence(priorP10, priorP90, 0, result.forecastUsed);

    priorLogErrors.push(log10Error(priorMedian, truthM));
    fusedLogErrors.push(log10Error(result.medianM, truthM));
    priorRelativeErrors.push(relativeError(priorMedian, truthM));
    fusedRelativeErrors.push(relativeError(result.medianM, truthM));
    priorCoverage.push(truthM >= priorP10 && truthM <= priorP90 ? 1 : 0);
    fusedCoverage.push(truthM >= result.p10M && truthM <= result.p90M ? 1 : 0);
    priorCategoryHits.push(
      categoryForVisibility(priorMedian) === categoryForVisibility(truthM) ? 1 : 0,
    );
    fusedCategoryHits.push(
      categoryForVisibility(result.medianM) === categoryForVisibility(truthM) ? 1 : 0,
    );
    priorConfidences.push(priorConfidence);
    fusedConfidences.push(result.confidence);
  }

  return {
    scenarioId: scenario.id,
    scenarioLabel: scenario.label,
    reportCount,
    prior: {
      log10Mae: mean(priorLogErrors),
      medianRelativeError: median(priorRelativeErrors),
      coverage80: mean(priorCoverage),
      categoryAccuracy: mean(priorCategoryHits),
      meanConfidence: mean(priorConfidences),
    },
    fused: {
      log10Mae: mean(fusedLogErrors),
      medianRelativeError: median(fusedRelativeErrors),
      coverage80: mean(fusedCoverage),
      categoryAccuracy: mean(fusedCategoryHits),
      meanConfidence: mean(fusedConfidences),
    },
  };
}

/**
 * Run the standard evaluation matrix: every scenario at several report densities.
 * The forecast seed is held fixed within a scenario so only the report count changes.
 */
export function runEvaluation(input: RunEvaluationInput): EvaluationRow[] {
  const scenarios = input.scenarios ?? SIMULATION_SCENARIOS;
  const reportCounts = input.reportCounts ?? [0, 40, 120];
  const rows: EvaluationRow[] = [];

  scenarios.forEach((scenario, scenarioIndex) => {
    const forecastSeed = input.seed + scenarioIndex * 1_000 + 1;
    for (const reportCount of reportCounts) {
      rows.push(
        evaluateScenario({
          scenario,
          reportCount,
          nowMs: input.nowMs,
          reportSeed: input.seed + scenarioIndex * 1_000 + reportCount * 10,
          forecastSeed,
        }),
      );
    }
  });

  return rows;
}
