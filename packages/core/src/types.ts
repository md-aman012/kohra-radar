/**
 * Domain types shared by backend, frontend and scripts.
 * Tunable numbers live in config.ts; this file only describes shapes.
 */

export interface LatLon {
  lat: number;
  lon: number;
}

export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** Range of visibility in metres. maxM === null means unbounded above. */
export interface RangeBand {
  minM: number;
  maxM: number | null;
}

/** LIVE = a real person's report. SIM = seeded simulated demo data. */
export type Source = "LIVE" | "SIM";

export type ReportMode = "landmark" | "generic";

export type LandmarkType =
  | "water_tower"
  | "tower"
  | "chimney"
  | "mast"
  | "place_of_worship"
  | "railway_station"
  | "bridge"
  | "building"
  | "other";

export interface Landmark {
  id: string;
  name: string;
  type: LandmarkType;
  lat: number;
  lon: number;
  /** 0..1-ish score computed once by scripts/fetch-landmarks.ts. */
  prominence: number;
}

export interface LadderItem {
  landmark: Landmark;
  distanceM: number;
  bandIndex: number;
}

export interface LadderResult {
  /** "generic" when fewer than LADDER_MIN_LANDMARKS landmarks are nearby. */
  mode: ReportMode;
  items: LadderItem[];
}

export interface LandmarkSelection {
  visibleLandmarkId: string | null;
  notVisibleLandmarkId: string | null;
  allVisible: boolean;
  noneVisible: boolean;
}

/** A visibility interval [minM, maxM]; maxM === null means unbounded above. */
export interface VisibilityInterval {
  minM: number;
  maxM: number | null;
}

/** Minimal report record consumed by the fusion engine. Pure data, no I/O. */
export interface FusionReport {
  id: string;
  lat: number;
  lon: number;
  accuracyM: number;
  mode: ReportMode;
  minM: number;
  maxM: number | null;
  /** Epoch milliseconds when the observation was made. */
  observedAtMs: number;
  source: Source;
}

export type ConfidenceLevel = "high" | "medium" | "low";

export type VisibilityCategory = "very_dense" | "dense" | "moderate" | "shallow" | "mist" | "clear";

/** One report that contributed to a cell posterior, for explainability. */
export interface ContributingReport {
  id: string;
  source: Source;
  mode: ReportMode;
  distanceM: number;
  ageMin: number;
  minM: number;
  /** null means unbounded above. */
  maxM: number | null;
  weight: number;
  accuracyM: number;
}

export interface FusionResult {
  /** K+1 log-spaced bin edges in metres. */
  binEdgesM: number[];
  /** Prior probability per bin (sums to 1). */
  prior: number[];
  /** Posterior probability per bin (sums to 1). */
  posterior: number[];
  medianM: number;
  p10M: number;
  p90M: number;
  /** 0..1, higher is more confident. */
  confidence: number;
  level: ConfidenceLevel;
  category: VisibilityCategory;
  /** Eligible reports within range and age window. */
  reportCount: number;
  /** Effective evidence W = sum of weights. */
  effectiveW: number;
  /** Age in minutes of the freshest eligible report, or null when none. */
  latestReportAgeMin: number | null;
  /** Distance in metres to the nearest eligible report, or null when none. */
  nearestReportDistanceM: number | null;
  /** Forecast visibility fed to the prior, or null if none was available. */
  forecastM: number | null;
  forecastUsed: boolean;
  /** Top contributing reports by weight (at most EXPLAIN_TOP_REPORTS). */
  topReports: ContributingReport[];
}
