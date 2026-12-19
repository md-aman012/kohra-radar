/**
 * Fog-aware stopping distance and collision risk assessment.
 * Uses the conservative p10 visibility from Part 1 fog fusion posterior.
 * Pure functions, no I/O.
 */

import { clamp } from "../geo.js";
import {
  ASSUMED_DECEL_MPS2,
  FOG_CAUTION_RANGE_FACTOR,
  FOG_VISIBILITY_REF_M,
  MIN_CLOSING_SPEED_MS,
  REACTION_TIME_S,
  RISK_CAUTION_TTC_S,
  RISK_CRITICAL_TTC_S,
  RISK_WARNING_TTC_S,
  STOPPING_VISIBILITY_SAFETY_FACTOR,
} from "./convoy-config.js";
import type {
  FogContext,
  RelativeState,
  RiskAssessment,
  RiskLevel,
  VehicleState,
} from "./convoy-types.js";
import { computeTtc } from "./relative.js";

/**
 * Kinematic stopping distance: v * tReact + v^2 / (2 * a).
 * Returns 0 when speedMs <= 0.
 */
export function stoppingDistanceMeters(
  speedMs: number,
  reactionTimeS: number = REACTION_TIME_S,
  decelMps2: number = ASSUMED_DECEL_MPS2,
): number {
  if (!Number.isFinite(speedMs) || speedMs <= 0) return 0;
  return speedMs * reactionTimeS + (speedMs * speedMs) / (2 * decelMps2);
}

/**
 * Normalise fog visibility input: returns null when unavailable or non-positive.
 */
function validVisibilityP10(fog: FogContext | null | undefined): number | null {
  const raw = fog?.visibilityP10M;
  if (raw === null || raw === undefined || !Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  return raw;
}

/**
 * Fog scaling factor in [0, 1]: 0 at >= 300 m visibility, approaching 1 near 0 m.
 * Returns 0 when visibility is unknown.
 */
export function computeFogFactor(visibilityP10M: number | null): number {
  if (visibilityP10M === null || !Number.isFinite(visibilityP10M) || visibilityP10M <= 0) {
    return 0;
  }
  return clamp(1 - visibilityP10M / FOG_VISIBILITY_REF_M, 0, 1);
}

/** Effective TTC thresholds (seconds) scaled by (1 + fogFactor). */
export function getTtcThresholds(fogFactor: number): {
  criticalS: number;
  warningS: number;
  cautionS: number;
} {
  const scale = 1 + clamp(fogFactor, 0, 1);
  return {
    criticalS: RISK_CRITICAL_TTC_S * scale,
    warningS: RISK_WARNING_TTC_S * scale,
    cautionS: RISK_CAUTION_TTC_S * scale,
  };
}

/**
 * Assess collision risk of `ego` against a neighbour described by `relative`,
 * optionally adjusted by Part 1's conservative visibility estimate (p10).
 */
export function assessCollisionRisk(
  ego: VehicleState,
  relative: RelativeState,
  fog: FogContext | null | undefined,
): RiskAssessment {
  const stoppingDistanceM = stoppingDistanceMeters(ego.speedMs);
  const visibilityP10M = validVisibilityP10(fog);
  const fogAdjusted = visibilityP10M !== null;
  const fogFactor = fogAdjusted ? computeFogFactor(visibilityP10M) : 0;
  const speedTooHighForVisibility =
    visibilityP10M !== null &&
    stoppingDistanceM > STOPPING_VISIBILITY_SAFETY_FACTOR * visibilityP10M;

  if (relative.relation !== "same_dir_ahead") {
    const reason =
      relative.relation === "oncoming"
        ? "Oncoming vehicle (shown on radar, not alerted in MVP)"
        : relative.relation === "same_dir_behind"
          ? "Vehicle behind"
          : "Vehicle outside same-road corridor";
    return {
      level: "none",
      ttcS: null,
      gapM: null,
      closingSpeedMs: relative.closingSpeedMs,
      stoppingDistanceM,
      speedTooHighForVisibility,
      fogAdjusted,
      fogFactor,
      reasons: [reason],
    };
  }

  const { gapM, ttcS } = computeTtc(relative.alongTrackM, relative.closingSpeedMs);
  const thresholds = getTtcThresholds(fogFactor);
  const isClosing = relative.closingSpeedMs > MIN_CLOSING_SPEED_MS;
  const closingStoppingM = isClosing ? stoppingDistanceMeters(relative.closingSpeedMs) : 0;
  const withinFogCautionRange =
    visibilityP10M !== null && relative.distanceM <= FOG_CAUTION_RANGE_FACTOR * visibilityP10M;

  const reasons: string[] = [];
  let level: RiskLevel = "none";

  const isCriticalByTtc = ttcS !== null && ttcS < thresholds.criticalS;
  const isCriticalByGap = isClosing && gapM < closingStoppingM;

  if (isCriticalByTtc || isCriticalByGap) {
    level = "critical";
    if (isCriticalByTtc && ttcS !== null) {
      reasons.push(
        `Vehicle ${Math.round(relative.alongTrackM)} m ahead closing at ${relative.closingSpeedMs.toFixed(1)} m/s (${ttcS.toFixed(1)} s to contact, critical < ${thresholds.criticalS.toFixed(1)} s)`,
      );
    }
    if (isCriticalByGap) {
      reasons.push(
        `Gap ${Math.round(Math.max(0, gapM))} m is less than closing stopping distance (${Math.round(closingStoppingM)} m)`,
      );
    }
  } else if (ttcS !== null && ttcS < thresholds.warningS) {
    level = "warning";
    reasons.push(
      `Vehicle ${Math.round(relative.alongTrackM)} m ahead closing at ${relative.closingSpeedMs.toFixed(1)} m/s (${ttcS.toFixed(1)} s to contact, warning < ${thresholds.warningS.toFixed(1)} s)`,
    );
  } else if (
    (ttcS !== null && ttcS < thresholds.cautionS) ||
    (speedTooHighForVisibility && withinFogCautionRange)
  ) {
    level = "caution";
    if (ttcS !== null && ttcS < thresholds.cautionS) {
      reasons.push(
        `Vehicle ${Math.round(relative.alongTrackM)} m ahead closing at ${relative.closingSpeedMs.toFixed(1)} m/s (${ttcS.toFixed(1)} s to contact, caution < ${thresholds.cautionS.toFixed(1)} s)`,
      );
    }
  }

  if (
    speedTooHighForVisibility &&
    visibilityP10M !== null &&
    (withinFogCautionRange || level !== "none")
  ) {
    reasons.push(
      `Stopping distance (${Math.round(stoppingDistanceM)} m) exceeds 80% of conservative fog visibility (${Math.round(visibilityP10M)} m)`,
    );
  }

  if (visibilityP10M !== null) {
    if (fogFactor > 0 && level !== "none") {
      reasons.push(
        `Fog visibility p10 about ${Math.round(visibilityP10M)} m (TTC margins widened by ${Math.round(fogFactor * 100)}%)`,
      );
    }
  } else if (level !== "none") {
    reasons.push("Fog visibility unknown (no fog adjustment applied)");
  }

  if (reasons.length === 0) {
    reasons.push(
      isClosing && ttcS !== null
        ? `Vehicle ${Math.round(relative.alongTrackM)} m ahead (${ttcS.toFixed(1)} s to contact)`
        : `Vehicle ${Math.round(relative.alongTrackM)} m ahead (not closing)`,
    );
  }

  return {
    level,
    ttcS,
    gapM,
    closingSpeedMs: relative.closingSpeedMs,
    stoppingDistanceM,
    speedTooHighForVisibility,
    fogAdjusted,
    fogFactor,
    reasons,
  };
}
