/**
 * Domain types for Convoy Guard (Part 2).
 * Pure data shapes with no I/O dependencies.
 */

import type { LatLon, Source } from "../types.js";

export type HazardType = "stopped_vehicle" | "accident" | "obstruction";

export type RiskLevel = "none" | "caution" | "warning" | "critical";

export type VehicleRelation =
  "same_dir_ahead" | "same_dir_behind" | "oncoming" | "adjacent_or_cross";

export interface LocalPoint {
  eastM: number;
  northM: number;
}

export interface VehicleState extends LatLon {
  vehicleId: string;
  speedMs: number;
  headingDeg: number;
  accuracyM: number;
  /** Epoch milliseconds when the GPS fix was captured. */
  tsMs: number;
  source: Source;
}

export interface RelativeState {
  eastM: number;
  northM: number;
  distanceM: number;
  /** Distance along ego's heading (metres). Positive = ahead of ego. */
  alongTrackM: number;
  /** Lateral offset perpendicular to ego's heading (metres). Positive = right of ego. */
  crossTrackM: number;
  /** Signed angle (other - ego) in (-180, 180]. */
  headingDiffDeg: number;
  /** |headingDiffDeg| in [0, 180]. */
  absHeadingDiffDeg: number;
  /** Relative velocity of other minus ego in local east/north frame (m/s). */
  relVelEastMs: number;
  relVelNorthMs: number;
  /** Positive when ego is closing in on other along ego's heading (m/s). */
  closingSpeedMs: number;
  relation: VehicleRelation;
}

export interface FogContext {
  /** Conservative p10 visibility in metres from Part 1 fusion posterior, or null if unknown. */
  visibilityP10M: number | null;
  medianM?: number | null;
  confidence?: number | null;
}

export interface RiskAssessment {
  level: RiskLevel;
  ttcS: number | null;
  gapM: number | null;
  closingSpeedMs: number;
  stoppingDistanceM: number;
  speedTooHighForVisibility: boolean;
  fogAdjusted: boolean;
  fogFactor: number;
  reasons: string[];
}

export interface SpeedSample {
  tsMs: number;
  speedMs: number;
  accuracyM: number;
}

export interface BrakeEvent {
  vehicleId: string;
  tsMs: number;
  decelMps2: number;
  speedBeforeMs: number;
  speedAfterMs: number;
  dropFraction: number;
  trigger: "decel" | "speed_drop";
}

export interface BrakeDetectorState {
  samples: SpeedSample[];
  consecutiveBrakeCount: number;
  lastSmoothedSpeedMs: number | null;
  lastSmoothedTsMs: number | null;
  lastEventTsMs: number | null;
}

export interface HazardRecord extends LatLon {
  id: string;
  type: HazardType;
  headingDeg?: number | null;
  source: Source;
  tsMs: number;
  /** TTL expiry in epoch seconds. */
  expiresAt: number;
}

export interface HazardRelevance {
  hazardId: string;
  type: HazardType;
  relevant: boolean;
  distanceM: number;
  bearingDeg: number;
  bearingDiffDeg: number;
  etaS: number | null;
  reason: string;
}

export interface AlertRecord {
  level: RiskLevel;
  lastSentMs: number;
}

export interface AlertDedupeState {
  entries: Record<string, AlertRecord>;
}

export interface AlertDecision {
  shouldSend: boolean;
  effectiveLevel: RiskLevel;
  reason: string;
  nextState: AlertDedupeState;
}
