/**
 * JSON shapes exchanged by the Kohra Radar HTTP API, shared by backend and web app.
 * Type-only module: no runtime code or tunable constants.
 */

import type {
  BBox,
  ConfidenceLevel,
  ContributingReport,
  Landmark,
  LatLon,
  ReportMode,
  Source,
  VisibilityCategory,
  VisibilityInterval,
} from "./types.js";

/** Error envelope returned by every non-2xx HTTP API response. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}

export interface CitySummary {
  id: string;
  name: string;
  nameHi: string;
  center: LatLon;
  bbox: BBox;
  timezone: string;
}

/** GET /v1/landmarks */
export interface LandmarksResponse {
  city: CitySummary;
  count: number;
  attribution: string;
  landmarks: Landmark[];
}

/** Request body for POST /v1/reports (raw user and landmark answers, no distances). */
export interface ReportSubmission {
  deviceId: string;
  observedAtMs?: number;
  lat: number;
  lon: number;
  accuracyM: number;
  mode: ReportMode;
  visibleLandmarkId?: string | null;
  notVisibleLandmarkId?: string | null;
  allVisible?: boolean;
  noneVisible?: boolean;
  genericBand?: number | null;
}

/** Response body for POST /v1/reports. */
export interface ReportCreatedResponse {
  id: string;
  source: Source;
  mode: ReportMode;
  observedAtMs: number;
  receivedAtMs: number;
  interval: VisibilityInterval;
}

export interface FogForecastSummary {
  available: boolean;
  fetchedAtMs: number | null;
  provider: string | null;
  sampleCount: number;
}

export interface FogCell {
  index: number;
  row: number;
  col: number;
  center: LatLon;
  bbox: BBox;
  medianM: number;
  p10M: number;
  p90M: number;
  confidence: number;
  level: ConfidenceLevel;
  category: VisibilityCategory;
  reportCount: number;
  forecastUsed: boolean;
  forecastM: number | null;
  latestReportAgeMin: number | null;
  nearestReportDistanceM: number | null;
  /** Probability mass per visibility bin (prior). */
  prior: number[];
  /** Probability mass per visibility bin (posterior). */
  posterior: number[];
  topReports: ContributingReport[];
}

/** GET /v1/fog?source=LIVE|SIM */
export interface FogResponse {
  generatedAtMs: number;
  source: Source;
  city: CitySummary;
  grid: { rows: number; cols: number };
  /** Shared K+1 log-spaced bin edges in metres for every cell. */
  binEdgesM: number[];
  forecast: FogForecastSummary;
  cells: FogCell[];
}
