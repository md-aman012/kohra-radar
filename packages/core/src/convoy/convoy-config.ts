/**
 * Single source of truth for every tunable constant in Convoy Guard (Part 2).
 * Part 1 fog fusion constants remain untouched in ../config.ts.
 */

import type { BBox } from "../types.js";

/* ------------------------------------------------------------------ */
/* Region, storage & protocol limits                                   */
/* ------------------------------------------------------------------ */

/** Generous Patna-region bounding box (~33 km N-S x ~45 km E-W) for highway corridors. */
export const CONVOY_REGION_ID = "patna";
export const CONVOY_REGION_BBOX: BBox = {
  south: 25.45,
  west: 84.9,
  north: 25.75,
  east: 85.35,
};

/** Lat/lon stored for vehicles rounded to 5 decimals (~1.1 m) for PII minimisation. */
export const CONVOY_COORD_DECIMALS = 5;

/** Default neighbour search radius around sender (metres). */
export const CONVOY_DEFAULT_NEIGHBOUR_RADIUS_M = 500;
/** Brake alerts are pushed to vehicles behind within this distance (metres). */
export const CONVOY_BRAKE_ALERT_RADIUS_M = 400;
/** Hazards are pushed to approaching vehicles within this distance (metres). */
export const CONVOY_HAZARD_RADIUS_M = 2000;

/** DynamoDB TTLs (seconds). */
export const CONVOY_POSITION_TTL_SECONDS = 60;
export const CONVOY_HAZARD_TTL_SECONDS = 1800; // 30 minutes
export const CONVOY_EVENT_TTL_SECONDS = 7200; // 2 hours
export const CONVOY_CONNECTION_TTL_SECONDS = 7200; // 2 hours

/** Validation and rate-limit bounds. */
export const CONVOY_MAX_SPEED_MS = 70; // ~252 km/h
export const CONVOY_MIN_HEADING_DEG = 0;
export const CONVOY_MAX_HEADING_DEG = 359.999;
export const CONVOY_MAX_WS_PAYLOAD_BYTES = 2048;
export const CONVOY_MAX_POS_RATE_PER_SEC = 2;
export const CONVOY_MAX_VEHICLE_AGE_MS = 15_000;
export const CONVOY_VEHICLE_ID_ROTATE_MIN = 15;
export const CONVOY_FOG_CACHE_TTL_MS = 30_000;

/* ------------------------------------------------------------------ */
/* Relative geometry & road classification                             */
/* ------------------------------------------------------------------ */

/** Vehicles with |heading diff| < this are considered same-direction. */
export const SAME_DIRECTION_MAX_HEADING_DIFF_DEG = 30;
/** Vehicles with |heading diff| > this are classified as oncoming (not alerted in MVP). */
export const ONCOMING_MIN_HEADING_DIFF_DEG = 150;
/** Maximum lateral offset (metres) to treat a vehicle as on the same road. */
export const SAME_ROAD_MAX_CROSS_TRACK_M = 20;
/** Assumed length of a vehicle (metres) subtracted from along-track distance to form gap. */
export const ASSUMED_VEHICLE_LENGTH_M = 5;
/** Minimum closing speed (m/s) required before computing a finite TTC. */
export const MIN_CLOSING_SPEED_MS = 0.5;

/* ------------------------------------------------------------------ */
/* Fog-aware collision risk                                            */
/* ------------------------------------------------------------------ */

/** Driver + system reaction time (seconds). */
export const REACTION_TIME_S = 1.5;
/** Assumed comfortable/emergency braking deceleration (m/s^2). */
export const ASSUMED_DECEL_MPS2 = 4.0;
/** speedTooHighForVisibility if stoppingDistance(mySpeed) > factor * visibilityP10. */
export const STOPPING_VISIBILITY_SAFETY_FACTOR = 0.8;

/** Base TTC thresholds (seconds) before fog scaling. */
export const RISK_CRITICAL_TTC_S = 3.0;
export const RISK_WARNING_TTC_S = 6.0;
export const RISK_CAUTION_TTC_S = 10.0;

/** Reference visibility (metres) where fogFactor transitions from 0 (clear) to 1 (zero vis). */
export const FOG_VISIBILITY_REF_M = 300;
/** Caution if speeding for visibility and a lead vehicle is within factor * visibilityP10. */
export const FOG_CAUTION_RANGE_FACTOR = 2.0;

/* ------------------------------------------------------------------ */
/* Sudden braking detection                                            */
/* ------------------------------------------------------------------ */

/** 3-sample median filter window to reject single-sample GPS speed spikes. */
export const BRAKE_MEDIAN_WINDOW = 3;
/** Minimum smoothed deceleration (m/s^2) considered hard braking. */
export const BRAKE_DECEL_THRESHOLD_MPS2 = 3.0;
/** Consecutive smoothed samples meeting BRAKE_DECEL_THRESHOLD_MPS2 to trigger. */
export const BRAKE_MIN_CONSECUTIVE_SAMPLES = 2;
/** Alternative trigger: fractional speed drop within BRAKE_DROP_WINDOW_S. */
export const BRAKE_DROP_FRACTION = 0.3;
export const BRAKE_DROP_WINDOW_S = 3.0;
/** Ignore samples worse than this GPS accuracy (metres). */
export const BRAKE_MAX_ACCURACY_M = 50;
/** Ignore samples slower than this speed (m/s) to avoid stop-and-go noise. */
export const BRAKE_MIN_SPEED_MS = 5.0;
/** Minimum gap between emitted brake events per vehicle (ms). */
export const BRAKE_DEBOUNCE_MS = 10_000;
/** Maximum delta time (seconds) between consecutive samples before resetting streak. */
export const BRAKE_MAX_DT_S = 5.0;

/* ------------------------------------------------------------------ */
/* Hazard approach relevance                                           */
/* ------------------------------------------------------------------ */

export const HAZARD_MAX_DISTANCE_M = 2000;
export const HAZARD_MAX_BEARING_DIFF_DEG = 30;
export const HAZARD_MIN_SPEED_MS = 3.0;

/* ------------------------------------------------------------------ */
/* Alert de-duplication & hysteresis                                   */
/* ------------------------------------------------------------------ */

/** Minimum interval before repeating the same alert key at the same or lower level (ms). */
export const ALERT_DEDUPE_WINDOW_MS = 20_000;
/** TTC multiplier required before de-escalating a risk level (reduces flicker). */
export const HYSTERESIS_RELEASE_MARGIN = 1.25;
