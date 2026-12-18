/**
 * Bayesian fusion of crowd visibility-interval reports with a forecast prior.
 *
 * Pure functions only: no I/O and no clock access. Callers pass `nowMs`.
 * All tunable constants come from config.ts.
 */

import {
  CATEGORY_THRESHOLDS_M,
  CONFIDENCE_EVIDENCE_BASE,
  CONFIDENCE_EVIDENCE_GAIN,
  CONFIDENCE_FULL_EVIDENCE_W,
  CONFIDENCE_HIGH_MIN,
  CONFIDENCE_MEDIUM_MIN,
  CONFIDENCE_SPREAD_DIVISOR,
  EXPLAIN_TOP_REPORTS,
  FUSION_BIN_EDGE_COUNT,
  FUSION_MAX_VIS_M,
  FUSION_MIN_VIS_M,
  LIKELIHOOD_EPS,
  LOW_ACCURACY_THRESHOLD_M,
  MS_PER_MINUTE,
  NO_FORECAST_CONFIDENCE_CAP,
  PRIOR_FORECAST_WEIGHT,
  PRIOR_LOG_SIGMA,
  PRIOR_UNIFORM_WEIGHT,
  REPORT_MAX_AGE_MIN,
  REPORT_MAX_RANGE_M,
  WEIGHT_DECAY_TAU_MIN,
  WEIGHT_GENERIC_RELIABILITY,
  WEIGHT_LANDMARK_RELIABILITY,
  WEIGHT_LOW_ACCURACY_FACTOR,
  WEIGHT_RANGE_L_M,
} from "./config.js";
import { clamp, haversineMeters } from "./geo.js";
import type {
  ConfidenceLevel,
  ContributingReport,
  FusionReport,
  FusionResult,
  LatLon,
  VisibilityCategory,
} from "./types.js";

/* ------------------------------------------------------------------ */
/* Normal / lognormal CDF                                              */
/* ------------------------------------------------------------------ */

// Abramowitz & Stegun 7.1.26 erf approximation, |error| < 1.5e-7.
// These are fixed mathematical approximation coefficients, not tunable model constants.
const ERF_P = 0.3275911;
const ERF_A1 = 0.254829592;
const ERF_A2 = -0.284496736;
const ERF_A3 = 1.421413741;
const ERF_A4 = -1.453152027;
const ERF_A5 = 1.061405429;
const HALF = 0.5;

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + ERF_P * ax);
  const poly = t * (ERF_A1 + t * (ERF_A2 + t * (ERF_A3 + t * (ERF_A4 + t * ERF_A5))));
  return sign * (1 - poly * Math.exp(-ax * ax));
}

export function normalCdf(z: number): number {
  return HALF * (1 + erf(z / Math.SQRT2));
}

/** CDF of a lognormal distribution with the given median and sigma of ln(V). */
export function lognormalCdf(x: number, medianM: number, sigmaLn: number): number {
  if (x <= 0) return 0;
  return normalCdf(Math.log(x / medianM) / sigmaLn);
}

/* ------------------------------------------------------------------ */
/* Bins                                                                */
/* ------------------------------------------------------------------ */

/** K=28 log-spaced edges from 20 m to 12,000 m (=> 27 bins). */
export function buildBinEdges(): number[] {
  const edges: number[] = [];
  const logMin = Math.log(FUSION_MIN_VIS_M);
  const logMax = Math.log(FUSION_MAX_VIS_M);
  for (let i = 0; i < FUSION_BIN_EDGE_COUNT; i++) {
    const frac = i / (FUSION_BIN_EDGE_COUNT - 1);
    edges.push(Math.exp(logMin + frac * (logMax - logMin)));
  }
  edges[0] = FUSION_MIN_VIS_M;
  edges[edges.length - 1] = FUSION_MAX_VIS_M;
  return edges;
}

export const FUSION_BIN_EDGES: readonly number[] = buildBinEdges();
export const FUSION_BIN_COUNT = FUSION_BIN_EDGES.length - 1;

/* ------------------------------------------------------------------ */
/* Prior                                                               */
/* ------------------------------------------------------------------ */

/**
 * Prior over visibility bins:
 *   with forecast:    0.9 * lognormal(median = forecast, sigma_ln = 1.0) + 0.1 * uniform
 *   without forecast: uniform
 * The uniform component is log-uniform (equal mass per log-spaced bin). The lognormal is
 * truncated to the bin domain and renormalised. Result sums to 1.
 */
export function computePrior(forecastVisibilityM: number | null): number[] {
  const binCount = FUSION_BIN_COUNT;
  const uniformBin = 1 / binCount;
  const hasForecast =
    forecastVisibilityM !== null && Number.isFinite(forecastVisibilityM) && forecastVisibilityM > 0;

  if (!hasForecast) {
    return new Array<number>(binCount).fill(uniformBin);
  }

  const masses: number[] = [];
  let massTotal = 0;
  for (let k = 0; k < binCount; k++) {
    const lower = FUSION_BIN_EDGES[k] as number;
    const upper = FUSION_BIN_EDGES[k + 1] as number;
    const mass = Math.max(
      0,
      lognormalCdf(upper, forecastVisibilityM, PRIOR_LOG_SIGMA) -
        lognormalCdf(lower, forecastVisibilityM, PRIOR_LOG_SIGMA),
    );
    masses.push(mass);
    massTotal += mass;
  }

  const raw = masses.map((mass) => {
    const lognormalPart = massTotal > 0 ? mass / massTotal : uniformBin;
    return PRIOR_FORECAST_WEIGHT * lognormalPart + PRIOR_UNIFORM_WEIGHT * uniformBin;
  });
  const total = raw.reduce((sum, value) => sum + value, 0);
  return raw.map((value) => value / total);
}

/* ------------------------------------------------------------------ */
/* Interval / bin overlap                                              */
/* ------------------------------------------------------------------ */

/**
 * Fraction of a bin's log-width covered by [minM, maxM].
 * maxM may be Infinity for an unbounded interval. Zero-width intervals cover nothing.
 */
export function binOverlapFraction(
  minM: number,
  maxM: number,
  binLowerM: number,
  binUpperM: number,
): number {
  if (!Number.isFinite(minM) || !(maxM > 0) || !(maxM > minM)) return 0;

  const binLogLower = Math.log10(binLowerM);
  const binLogUpper = Math.log10(binUpperM);
  const intervalLogLower = minM > 0 ? Math.log10(minM) : -Infinity;
  const intervalLogUpper = Number.isFinite(maxM) ? Math.log10(maxM) : Infinity;

  const lower = Math.max(binLogLower, intervalLogLower);
  const upper = Math.min(binLogUpper, intervalLogUpper);
  if (upper <= lower) return 0;

  return (upper - lower) / (binLogUpper - binLogLower);
}

/* ------------------------------------------------------------------ */
/* Weights                                                             */
/* ------------------------------------------------------------------ */

/** Age of a report in minutes; future timestamps (clock skew) are clamped to 0. */
export function reportAgeMin(observedAtMs: number, nowMs: number): number {
  return Math.max(0, (nowMs - observedAtMs) / MS_PER_MINUTE);
}

function weightFor(report: FusionReport, distanceM: number, ageMin: number): number {
  const reliability =
    report.mode === "landmark" ? WEIGHT_LANDMARK_RELIABILITY : WEIGHT_GENERIC_RELIABILITY;
  const accuracyFactor =
    report.accuracyM > LOW_ACCURACY_THRESHOLD_M ? WEIGHT_LOW_ACCURACY_FACTOR : 1;
  const spatial = Math.exp(-HALF * (distanceM / WEIGHT_RANGE_L_M) ** 2);
  const temporal = Math.exp(-ageMin / WEIGHT_DECAY_TAU_MIN);
  return reliability * accuracyFactor * spatial * temporal;
}

/** Raw evidence weight of a report at a cell centre (eligibility filtering is separate). */
export function computeReportWeight(report: FusionReport, cell: LatLon, nowMs: number): number {
  const distanceM = haversineMeters(cell, { lat: report.lat, lon: report.lon });
  const ageMin = reportAgeMin(report.observedAtMs, nowMs);
  return weightFor(report, distanceM, ageMin);
}

/* ------------------------------------------------------------------ */
/* Quantiles                                                           */
/* ------------------------------------------------------------------ */

/**
 * Quantile of a discrete posterior. Within a bin the distribution is treated as uniform
 * in log10(visibility); the result is interpolated on a log scale.
 */
export function quantileFromPosterior(
  edges: readonly number[],
  probabilities: readonly number[],
  q: number,
): number {
  if (probabilities.length === 0) {
    throw new Error("Cannot compute a quantile of an empty distribution");
  }
  if (q <= 0) {
    const firstPositive = probabilities.findIndex((p) => p > 0);
    return edges[Math.max(0, firstPositive)] as number;
  }
  if (q >= 1) {
    let lastPositive = probabilities.length - 1;
    while (lastPositive >= 0 && (probabilities[lastPositive] as number) <= 0) lastPositive--;
    return edges[lastPositive + 1] as number;
  }

  let cumulative = 0;
  let lastPositive = -1;
  for (let k = 0; k < probabilities.length; k++) {
    const p = probabilities[k] as number;
    if (p <= 0) continue;
    lastPositive = k;
    if (q <= cumulative + p) {
      const lower = edges[k] as number;
      const upper = edges[k + 1] as number;
      const frac = clamp((q - cumulative) / p, 0, 1);
      if (frac === 0) return lower;
      if (frac === 1) return upper;
      const logLower = Math.log10(lower);
      const logUpper = Math.log10(upper);
      return 10 ** (logLower + frac * (logUpper - logLower));
    }
    cumulative += p;
  }

  // Floating-point cumulative may fall a hair short of q at the top of the support.
  return lastPositive >= 0
    ? (edges[lastPositive + 1] as number)
    : (edges[edges.length - 1] as number);
}

/* ------------------------------------------------------------------ */
/* Confidence and category                                             */
/* ------------------------------------------------------------------ */

/**
 * confidence = clamp(1 - log10(p90/p10)/2, 0, 1) * (0.5 + 0.5 * min(1, W/3)),
 * capped below "medium" when no forecast prior was available.
 */
export function computeConfidence(
  p10M: number,
  p90M: number,
  effectiveW: number,
  forecastUsed: boolean,
): number {
  const ratio = p90M / p10M;
  const spreadScore = clamp(1 - Math.log10(ratio) / CONFIDENCE_SPREAD_DIVISOR, 0, 1);
  const evidenceScore =
    CONFIDENCE_EVIDENCE_BASE +
    CONFIDENCE_EVIDENCE_GAIN * Math.min(1, effectiveW / CONFIDENCE_FULL_EVIDENCE_W);
  const raw = clamp(spreadScore * evidenceScore, 0, 1);
  return forecastUsed ? raw : Math.min(raw, NO_FORECAST_CONFIDENCE_CAP);
}

export function confidenceLevel(confidence: number): ConfidenceLevel {
  if (confidence >= CONFIDENCE_HIGH_MIN) return "high";
  if (confidence >= CONFIDENCE_MEDIUM_MIN) return "medium";
  return "low";
}

/** IMD-style fog category from a visibility estimate in metres. */
export function categoryForVisibility(medianM: number): VisibilityCategory {
  const t = CATEGORY_THRESHOLDS_M;
  if (medianM < t.veryDenseUpper) return "very_dense";
  if (medianM < t.denseUpper) return "dense";
  if (medianM < t.moderateUpper) return "moderate";
  if (medianM < t.shallowUpper) return "shallow";
  if (medianM <= t.mistUpper) return "mist";
  return "clear";
}

/* ------------------------------------------------------------------ */
/* Fusion                                                              */
/* ------------------------------------------------------------------ */

export interface FuseCellInput {
  cell: LatLon;
  nowMs: number;
  forecastVisibilityM: number | null;
  reports: readonly FusionReport[];
}

/**
 * Fuse all reports into a posterior over visibility bins for one cell.
 * Reports at age >= REPORT_MAX_AGE_MIN or distance > REPORT_MAX_RANGE_M are ignored.
 */
export function fuseCell(input: FuseCellInput): FusionResult {
  const { cell, nowMs, reports } = input;

  const forecastM =
    input.forecastVisibilityM !== null &&
    Number.isFinite(input.forecastVisibilityM) &&
    input.forecastVisibilityM > 0
      ? input.forecastVisibilityM
      : null;
  const forecastUsed = forecastM !== null;

  const prior = computePrior(forecastM);
  const binEdgesM = [...FUSION_BIN_EDGES];
  const logPosterior = prior.map((p) => Math.log(p));

  const contributors: ContributingReport[] = [];
  let effectiveW = 0;
  let latestReportAgeMin: number | null = null;
  let nearestReportDistanceM: number | null = null;

  for (const report of reports) {
    const ageMin = reportAgeMin(report.observedAtMs, nowMs);
    if (ageMin >= REPORT_MAX_AGE_MIN) continue;

    const distanceM = haversineMeters(cell, { lat: report.lat, lon: report.lon });
    if (distanceM > REPORT_MAX_RANGE_M) continue;

    const weight = weightFor(report, distanceM, ageMin);
    if (!(weight > 0)) continue;

    const intervalMax = report.maxM === null ? Infinity : report.maxM;

    for (let k = 0; k < FUSION_BIN_COUNT; k++) {
      const overlap = binOverlapFraction(
        report.minM,
        intervalMax,
        binEdgesM[k] as number,
        binEdgesM[k + 1] as number,
      );
      const likelihood = 1 - weight + weight * (LIKELIHOOD_EPS + (1 - LIKELIHOOD_EPS) * overlap);
      logPosterior[k] = (logPosterior[k] as number) + Math.log(likelihood);
    }

    effectiveW += weight;
    latestReportAgeMin =
      latestReportAgeMin === null ? ageMin : Math.min(latestReportAgeMin, ageMin);
    nearestReportDistanceM =
      nearestReportDistanceM === null ? distanceM : Math.min(nearestReportDistanceM, distanceM);

    contributors.push({
      id: report.id,
      source: report.source,
      mode: report.mode,
      distanceM,
      ageMin,
      minM: report.minM,
      maxM: report.maxM,
      weight,
      accuracyM: report.accuracyM,
    });
  }

  let posterior: number[];
  if (contributors.length === 0) {
    // No evidence: posterior is exactly the prior.
    posterior = [...prior];
  } else {
    const maxLog = Math.max(...logPosterior);
    const unnormalized = logPosterior.map((lp) => Math.exp(lp - maxLog));
    const total = unnormalized.reduce((sum, value) => sum + value, 0);
    posterior = unnormalized.map((value) => value / total);
  }

  const p10M = quantileFromPosterior(binEdgesM, posterior, 0.1);
  const medianM = quantileFromPosterior(binEdgesM, posterior, 0.5);
  const p90M = quantileFromPosterior(binEdgesM, posterior, 0.9);

  const confidence = computeConfidence(p10M, p90M, effectiveW, forecastUsed);
  const level = confidenceLevel(confidence);
  const category = categoryForVisibility(medianM);

  const topReports = [...contributors]
    .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id))
    .slice(0, EXPLAIN_TOP_REPORTS);

  return {
    binEdgesM,
    prior,
    posterior,
    medianM,
    p10M,
    p90M,
    confidence,
    level,
    category,
    reportCount: contributors.length,
    effectiveW,
    latestReportAgeMin,
    nearestReportDistanceM,
    forecastM,
    forecastUsed,
    topReports,
  };
}
