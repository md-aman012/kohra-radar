/**
 * Single source of truth for every tunable constant in Kohra Radar.
 * Nothing in fusion.ts / ladder.ts / geo.ts should hardcode a tunable value.
 */

import type { BBox, LatLon, RangeBand } from "./types.js";

export const APP_NAME = "Kohra Radar";

export interface CityConfig {
  readonly id: string;
  readonly name: string;
  readonly nameHi: string;
  readonly bbox: BBox;
  readonly center: LatLon;
  readonly timezone: string;
}

/** Demo city. One city only for the hackathon scope. */
export const CITY: CityConfig = {
  id: "patna",
  name: "Patna",
  nameHi: "पटना",
  // Urban Patna bounding box; ~12 km north-south x ~15 km east-west.
  bbox: { south: 25.55, west: 85.05, north: 25.66, east: 85.2 },
  center: { lat: 25.5941, lon: 85.1376 },
  timezone: "Asia/Kolkata",
};

/* ------------------------------------------------------------------ */
/* Geo / grid                                                          */
/* ------------------------------------------------------------------ */

/** Mean Earth radius (IUGG) used by haversine distances. */
export const EARTH_RADIUS_M = 6_371_000;

/** 24x24 cells over the city bbox for GET /v1/fog (576 cells, fast enough for Lambda). */
export const GRID_ROWS = 24;
export const GRID_COLS = 24;

/** Lat/lon stored in DynamoDB are rounded to 4 decimals (~11 m) to limit PII precision. */
export const COORD_DECIMALS = 4;

/** Inverse-distance power for interpolating forecast visibility onto a cell centre. */
export const FORECAST_INTERP_POWER = 2;

export const MS_PER_MINUTE = 60_000;

/* ------------------------------------------------------------------ */
/* Fusion: discretisation                                              */
/* ------------------------------------------------------------------ */

/**
 * Spec: "K=28 log-spaced edges from 20 m to 12,000 m".
 * 28 edges => 27 bins. Tails outside [20 m, 12 km] are represented by the edge bins
 * and the lognormal prior is renormalised onto the edges.
 */
export const FUSION_BIN_EDGE_COUNT = 28;
export const FUSION_MIN_VIS_M = 20;
export const FUSION_MAX_VIS_M = 12_000;

/* ------------------------------------------------------------------ */
/* Fusion: prior                                                       */
/* ------------------------------------------------------------------ */

/** Weight of the lognormal forecast prior (spec 0.9). */
export const PRIOR_FORECAST_WEIGHT = 0.9;
/** Weight of the uniform outlier hedge in the prior (spec 0.1). */
export const PRIOR_UNIFORM_WEIGHT = 0.1;
/** sigma_ln of the forecast prior: forecast can easily be off by e^1~2.7x. */
export const PRIOR_LOG_SIGMA = 1.0;

/* ------------------------------------------------------------------ */
/* Fusion: per-report weight                                           */
/* ------------------------------------------------------------------ */

/** Spatial correlation length L: reports 1.5 km away get 0.61x weight. */
export const WEIGHT_RANGE_L_M = 1500;
/** Temporal decay tau: reports lose 63% weight every 45 minutes. */
export const WEIGHT_DECAY_TAU_MIN = 45;
/** Reliability r for a landmark-ladder tap (one clear visual comparison). */
export const WEIGHT_LANDMARK_RELIABILITY = 1.0;
/** Reliability r for a coarse generic visibility band. */
export const WEIGHT_GENERIC_RELIABILITY = 0.6;
/** Accuracy penalty for low-quality GPS fixes. */
export const WEIGHT_LOW_ACCURACY_FACTOR = 0.7;
/** GPS accuracy above this (metres) is considered low quality. */
export const LOW_ACCURACY_THRESHOLD_M = 100;

/** Reports farther than this from a cell centre are ignored (spec: 5 km). */
export const REPORT_MAX_RANGE_M = 5000;
/** Reports at or beyond this age are ignored (spec: < 3 h). Matches DynamoDB TTL 3h. */
export const REPORT_MAX_AGE_MIN = 180;
/** DynamoDB TTL for a report (seconds from observation), matching the 3 h eligibility window. */
export const REPORT_TTL_SECONDS = REPORT_MAX_AGE_MIN * 60;
/** Reject client timestamps more than this far in the future (clock-skew grace). */
export const REPORT_MAX_FUTURE_SKEW_MIN = 5;
/** Maximum accepted length of the client-generated device ID before SHA-256 hashing. */
export const DEVICE_ID_MAX_LENGTH = 256;
/** Minimum secret salt length required for SHA-256 device ID hashing. */
export const DEVICE_HASH_MIN_SALT_LENGTH = 16;
/** Maximum accepted API request body size in bytes. */
export const REQUEST_BODY_MAX_BYTES = 16_384;

/* ------------------------------------------------------------------ */
/* Fusion: likelihood                                                  */
/* ------------------------------------------------------------------ */

/** Floor eps: even a fully inconsistent report leaves 5% likelihood, so no single report can veto. */
export const LIKELIHOOD_EPS = 0.05;

/* ------------------------------------------------------------------ */
/* Fusion: confidence                                                  */
/* ------------------------------------------------------------------ */

/** Spread score = clamp(1 - log10(p90/p10) / divisor, 0, 1): ratio 100 => score 0. */
export const CONFIDENCE_SPREAD_DIVISOR = 2;
/** Evidence factor = base + gain * min(1, W / fullW); prior-only gets base 0.5. */
export const CONFIDENCE_EVIDENCE_BASE = 0.5;
export const CONFIDENCE_EVIDENCE_GAIN = 0.5;
/** W at which evidence saturates: ~3 full-weight reports. */
export const CONFIDENCE_FULL_EVIDENCE_W = 3;
/** Confidence >= 0.65 is "high". */
export const CONFIDENCE_HIGH_MIN = 0.65;
/** Confidence >= 0.35 is "medium", below is "low". */
export const CONFIDENCE_MEDIUM_MIN = 0.35;
/** With no forecast prior, confidence is capped below the medium threshold (forced "low"). */
export const NO_FORECAST_CONFIDENCE_CAP = 0.34;

/** Number of top-weight reports returned for the explainability drawer. */
export const EXPLAIN_TOP_REPORTS = 5;

/* ------------------------------------------------------------------ */
/* Fog categories (IMD-style, applied to the posterior median)         */
/* ------------------------------------------------------------------ */

/**
 * Boundaries in metres. Semantics:
 *   very_dense: v < 50
 *   dense:      50 <= v < 200
 *   moderate:   200 <= v < 500
 *   shallow:    500 <= v < 1000
 *   mist:       1000 <= v <= 4000
 *   clear:      v > 4000
 * IMD SOP for Weather Forecasting and Warning (Table 1, p.172) defines shallow/moderate/
 * dense/very dense at 1000/500/200/50 m visibility thresholds; mist/clear are the
 * extension agreed for this product.
 */
export const CATEGORY_THRESHOLDS_M = {
  veryDenseUpper: 50,
  denseUpper: 200,
  moderateUpper: 500,
  shallowUpper: 1000,
  mistUpper: 4000,
} as const;

/* ------------------------------------------------------------------ */
/* Landmark ladder                                                     */
/* ------------------------------------------------------------------ */

/** Seven distance bands (metres), lower inclusive / upper exclusive. */
export const LADDER_BANDS_M: readonly RangeBand[] = [
  { minM: 0, maxM: 60 },
  { minM: 60, maxM: 120 },
  { minM: 120, maxM: 200 },
  { minM: 200, maxM: 350 },
  { minM: 350, maxM: 600 },
  { minM: 600, maxM: 1000 },
  { minM: 1000, maxM: 2000 },
];

/** Fewer landmarks than this nearby => fall back to generic visibility bands. */
export const LADDER_MIN_LANDMARKS = 3;

/** Landmarks farther than this from the reporter are rejected / ignored by interval logic. */
export const LANDMARK_MAX_DISTANCE_M = 3000;

/* ------------------------------------------------------------------ */
/* Forecast ingestion (EventBridge -> Lambda -> Open-Meteo)            */
/* ------------------------------------------------------------------ */

/** Open-Meteo forecast endpoint used for the visibility prior. */
export const FORECAST_API_URL = "https://api.open-meteo.com/v1/forecast";
export const FORECAST_PROVIDER = "open-meteo";
/** EventBridge refresh cadence; keep in sync with template.yaml rate(30 minutes). */
export const FORECAST_REFRESH_MINUTES = 30;
/** Sample visibility on a 3x3 point grid across the city bbox, then IDW to cell centres. */
export const FORECAST_SAMPLE_GRID_SIZE = 3;
/** Fetch today + tomorrow (UTC) so an hour is always available near midnight. */
export const FORECAST_FETCH_DAYS = 2;
export const FORECAST_REQUEST_TIMEOUT_MS = 8000;

/** Attribution strings shown in the UI / API payloads. */
export const LANDMARKS_ATTRIBUTION = "Map data © OpenStreetMap contributors, ODbL 1.0";
export const FORECAST_ATTRIBUTION = "Weather data by Open-Meteo.com (CC BY 4.0)";

/* ------------------------------------------------------------------ */
/* Generic visibility bands (fallback when no useful ladder exists)    */
/* ------------------------------------------------------------------ */

/** Fixed generic bands, lower inclusive / upper exclusive; null = unbounded. */
export const GENERIC_BANDS_M: readonly RangeBand[] = [
  { minM: 0, maxM: 50 },
  { minM: 50, maxM: 100 },
  { minM: 100, maxM: 200 },
  { minM: 200, maxM: 500 },
  { minM: 500, maxM: 1000 },
  { minM: 1000, maxM: 2000 },
  { minM: 2000, maxM: null },
];

/* ------------------------------------------------------------------ */
/* Simulation and offline evaluation (SIMULATED data only)             */
/* ------------------------------------------------------------------ */

/** Share of synthetic reports that use generic bands; the rest use landmark intervals. */
export const SIMULATION_GENERIC_REPORT_SHARE = 0.65;
/** Share of synthetic reports that pick an adjacent generic band (wrong but close). */
export const SIMULATION_ADJACENT_BAND_SHARE = 0.12;
/** Share of synthetic reports that pick a generic band two steps away (outlier). */
export const SIMULATION_OUTLIER_BAND_SHARE = 0.08;
/** Share of synthetic reports with good GPS accuracy (5-50 m); the rest are 100-300 m. */
export const SIMULATION_GOOD_ACCURACY_SHARE = 0.85;
/** Margin (minutes) kept below REPORT_MAX_AGE_MIN when spreading synthetic report ages. */
export const SIMULATION_DEFAULT_MAX_AGE_MARGIN_MIN = 30;
/** Lognormal sigma of ln(visibility) used to generate the coarse synthetic forecast prior. */
export const EVALUATION_FORECAST_LOG_SIGMA = 0.45;
