/**
 * Deterministic synthetic fog scenarios for demo seeding and offline evaluation.
 *
 * Pure functions only: no I/O and no clock access. Everything produced here is
 * SIMULATED demo data and must be labelled as such by callers and the UI.
 */

import {
  CITY,
  EVALUATION_FORECAST_LOG_SIGMA,
  FUSION_MAX_VIS_M,
  FUSION_MIN_VIS_M,
  GENERIC_BANDS_M,
  MS_PER_MINUTE,
  REPORT_MAX_AGE_MIN,
  SIMULATION_ADJACENT_BAND_SHARE,
  SIMULATION_DEFAULT_MAX_AGE_MARGIN_MIN,
  SIMULATION_GENERIC_REPORT_SHARE,
  SIMULATION_GOOD_ACCURACY_SHARE,
  SIMULATION_OUTLIER_BAND_SHARE,
} from "./config.js";
import { haversineMeters } from "./geo.js";
import type { ForecastSample } from "./geo.js";
import type { BBox, FusionReport, LatLon, RangeBand, ReportMode } from "./types.js";

export type SimulationScenarioId = "clear" | "river_fog" | "dense_centre" | "patchy";

export interface FogBlob {
  center: LatLon;
  /** Gaussian radius in metres; the blob fades to ~e^-0.5 at this distance. */
  radiusM: number;
  /** Reduction in log10(visibility) at the blob centre. */
  depthLog10: number;
}

export interface SimulationScenario {
  id: SimulationScenarioId;
  label: string;
  description: string;
  /** Background visibility away from any fog blob. */
  baseVisibilityM: number;
  blobs: readonly FogBlob[];
}

/**
 * Hand-built Patna scenarios. They are illustrative, not forecasts: the river-fog
 * scenario places a dense band near the Ganga, the dense-centre scenario covers
 * central Patna, and patchy is a set of smaller banks with clear gaps.
 */
export const SIMULATION_SCENARIOS: readonly SimulationScenario[] = [
  {
    id: "clear",
    label: "Clear",
    description: "Mostly clear with mild haze; visibility stays in the kilometres.",
    baseVisibilityM: 8_000,
    blobs: [{ center: { lat: 25.6, lon: 85.12 }, radiusM: 3_500, depthLog10: 0.25 }],
  },
  {
    id: "river_fog",
    label: "River fog",
    description: "Dense fog bank along the Ganga, clearer towards the south.",
    baseVisibilityM: 7_000,
    blobs: [
      { center: { lat: 25.625, lon: 85.09 }, radiusM: 2_200, depthLog10: 2.2 },
      { center: { lat: 25.628, lon: 85.15 }, radiusM: 2_600, depthLog10: 2.5 },
      { center: { lat: 25.62, lon: 85.19 }, radiusM: 1_800, depthLog10: 1.9 },
    ],
  },
  {
    id: "dense_centre",
    label: "Dense centre",
    description: "A dense fog patch over central Patna with better visibility at the edges.",
    baseVisibilityM: 6_000,
    blobs: [
      { center: { lat: 25.61, lon: 85.14 }, radiusM: 2_600, depthLog10: 2.4 },
      { center: { lat: 25.59, lon: 85.16 }, radiusM: 1_800, depthLog10: 1.5 },
    ],
  },
  {
    id: "patchy",
    label: "Patchy",
    description: "Several smaller fog patches separated by clearer gaps.",
    baseVisibilityM: 7_500,
    blobs: [
      { center: { lat: 25.57, lon: 85.1 }, radiusM: 1_300, depthLog10: 1.9 },
      { center: { lat: 25.61, lon: 85.13 }, radiusM: 1_100, depthLog10: 2.3 },
      { center: { lat: 25.64, lon: 85.17 }, radiusM: 1_500, depthLog10: 1.7 },
      { center: { lat: 25.59, lon: 85.19 }, radiusM: 1_200, depthLog10: 2.0 },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Deterministic RNG                                                   */
/* ------------------------------------------------------------------ */

/** Small, fast, deterministic PRNG (mulberry32). */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function gaussian(rng: () => number): number {
  const u1 = Math.max(rng(), Number.EPSILON);
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function randomPointInBbox(rng: () => number, bbox: BBox): LatLon {
  return {
    lat: bbox.south + rng() * (bbox.north - bbox.south),
    lon: bbox.west + rng() * (bbox.east - bbox.west),
  };
}

/* ------------------------------------------------------------------ */
/* Ground-truth visibility field                                       */
/* ------------------------------------------------------------------ */

/**
 * Ground-truth visibility at a point for one scenario. Log-visibility starts at
 * the scenario base and each fog blob subtracts a Gaussian depth. Clamped to the
 * fusion range so every truth value is representable on the shared bins.
 */
export function visibilityAt(scenario: SimulationScenario, point: LatLon): number {
  let log10Visibility = Math.log10(scenario.baseVisibilityM);
  for (const blob of scenario.blobs) {
    const distanceM = haversineMeters(point, blob.center);
    log10Visibility -= blob.depthLog10 * Math.exp(-0.5 * (distanceM / blob.radiusM) ** 2);
  }
  return Math.min(FUSION_MAX_VIS_M, Math.max(FUSION_MIN_VIS_M, 10 ** log10Visibility));
}

/* ------------------------------------------------------------------ */
/* Synthetic reports                                                   */
/* ------------------------------------------------------------------ */

function clampBandIndex(index: number): number {
  return Math.max(0, Math.min(GENERIC_BANDS_M.length - 1, index));
}

function genericBandIndexForVisibility(visibilityM: number): number {
  const index = GENERIC_BANDS_M.findIndex(
    (band) => visibilityM >= band.minM && (band.maxM === null || visibilityM < band.maxM),
  );
  return index === -1 ? GENERIC_BANDS_M.length - 1 : index;
}

function intervalForReport(
  mode: ReportMode,
  truthM: number,
  errorRoll: number,
  rng: () => number,
): RangeBand {
  if (mode === "generic") {
    const truthBand = genericBandIndexForVisibility(truthM);
    let bandIndex = truthBand;
    if (errorRoll < SIMULATION_ADJACENT_BAND_SHARE) {
      bandIndex = clampBandIndex(truthBand + (rng() < 0.5 ? -1 : 1));
    } else if (errorRoll < SIMULATION_ADJACENT_BAND_SHARE + SIMULATION_OUTLIER_BAND_SHARE) {
      bandIndex = clampBandIndex(truthBand + (rng() < 0.5 ? -2 : 2));
    }
    const band = GENERIC_BANDS_M[bandIndex];
    if (band === undefined) throw new Error("Simulation produced an invalid generic band index");
    return band;
  }

  // Landmark intervals are a distance range around the truth. The widest factor
  // covers the "I can only see / cannot see" uncertainty of a one-tap answer.
  const factor = errorRoll < 0.8 ? 1.5 : errorRoll < 0.92 ? 2.5 : 4;
  return {
    minM: Math.max(FUSION_MIN_VIS_M, truthM / factor),
    maxM: Math.min(FUSION_MAX_VIS_M, truthM * factor),
  };
}

export interface CreateSimulatedReportsInput {
  scenario: SimulationScenario;
  count: number;
  nowMs: number;
  seed: number;
  /** Reports are spread uniformly over [0, maxAgeMin). Default leaves a margin below TTL. */
  maxAgeMin?: number;
}

/**
 * Generate `count` deterministic synthetic reports for a scenario. Positions are
 * uniform over the city bbox, ages are spread across the eligibility window, and
 * 80% of reports encode the band containing the local ground truth.
 */
export function createSimulatedReports(input: CreateSimulatedReportsInput): FusionReport[] {
  const { scenario, count, nowMs, seed } = input;
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError("count must be a non-negative integer");
  }
  const maxAgeMin =
    input.maxAgeMin ?? Math.max(0, REPORT_MAX_AGE_MIN - SIMULATION_DEFAULT_MAX_AGE_MARGIN_MIN);
  if (!(maxAgeMin >= 0) || maxAgeMin >= REPORT_MAX_AGE_MIN) {
    throw new RangeError(`maxAgeMin must be in [0, ${REPORT_MAX_AGE_MIN})`);
  }
  const rng = createRng(seed);
  const reports: FusionReport[] = [];

  for (let i = 0; i < count; i++) {
    const point = randomPointInBbox(rng, CITY.bbox);
    const truthM = visibilityAt(scenario, point);
    const mode: ReportMode = rng() < SIMULATION_GENERIC_REPORT_SHARE ? "generic" : "landmark";
    const errorRoll = rng();
    const interval = intervalForReport(mode, truthM, errorRoll, rng);
    const accuracyM = rng() < SIMULATION_GOOD_ACCURACY_SHARE ? 5 + rng() * 45 : 100 + rng() * 200;
    const ageMin = rng() * maxAgeMin;

    reports.push({
      id: `sim-${scenario.id}-${seed}-${i}`,
      lat: point.lat,
      lon: point.lon,
      accuracyM,
      mode,
      minM: interval.minM,
      maxM: interval.maxM,
      observedAtMs: nowMs - Math.round(ageMin * MS_PER_MINUTE),
      source: "SIM",
    });
  }

  return reports;
}

/* ------------------------------------------------------------------ */
/* Synthetic forecast prior                                            */
/* ------------------------------------------------------------------ */

export interface CreateForecastSamplesInput {
  scenario: SimulationScenario;
  seed: number;
  /** Defaults to the 3x3 production forecast grid. */
  gridSize?: number;
  /** Lognormal error around the truth, mimicking a coarse real forecast. */
  logSigma?: number;
  bbox?: BBox;
}

/**
 * Sample the scenario truth on a coarse grid and add lognormal error, mimicking
 * Open-Meteo's coarse visibility prior. Returns one valid sample per grid point.
 */
export function createForecastSamples(input: CreateForecastSamplesInput): ForecastSample[] {
  const gridSize = input.gridSize ?? 3;
  if (!Number.isInteger(gridSize) || gridSize < 1) {
    throw new RangeError("gridSize must be a positive integer");
  }
  const bbox = input.bbox ?? CITY.bbox;
  const logSigma = input.logSigma ?? EVALUATION_FORECAST_LOG_SIGMA;
  if (!(logSigma >= 0)) throw new RangeError("logSigma must be >= 0");

  const rng = createRng(input.seed);
  const samples: ForecastSample[] = [];
  for (let row = 0; row < gridSize; row++) {
    for (let col = 0; col < gridSize; col++) {
      const point: LatLon = {
        lat: bbox.south + ((row + 0.5) / gridSize) * (bbox.north - bbox.south),
        lon: bbox.west + ((col + 0.5) / gridSize) * (bbox.east - bbox.west),
      };
      const truthM = visibilityAt(input.scenario, point);
      const forecastM = truthM * Math.exp(logSigma * gaussian(rng));
      samples.push({
        ...point,
        visibilityM: Math.min(FUSION_MAX_VIS_M, Math.max(FUSION_MIN_VIS_M, forecastM)),
      });
    }
  }
  return samples;
}
