/**
 * Hazard approach relevance and ETA calculation.
 * Reuses haversineMeters from Part 1 core.
 */

import { haversineMeters } from "../geo.js";
import {
  HAZARD_MAX_BEARING_DIFF_DEG,
  HAZARD_MAX_DISTANCE_M,
  HAZARD_MIN_SPEED_MS,
} from "./convoy-config.js";
import type { HazardRecord, HazardRelevance, VehicleState } from "./convoy-types.js";
import { bearingDeg, signedAngleDiffDeg } from "./projection.js";

/**
 * Determine whether `hazard` lies ahead of `ego` within 2 km and ±30° of heading
 * while `ego` is moving faster than 3 m/s.
 */
export function evaluateHazardRelevance(ego: VehicleState, hazard: HazardRecord): HazardRelevance {
  const distanceM = haversineMeters(ego, hazard);
  const bearing = bearingDeg(ego, hazard);
  const bearingDiffDeg = signedAngleDiffDeg(bearing, ego.headingDeg);
  const absDiff = Math.abs(bearingDiffDeg);

  if (distanceM >= HAZARD_MAX_DISTANCE_M) {
    return {
      hazardId: hazard.id,
      type: hazard.type,
      relevant: false,
      distanceM,
      bearingDeg: bearing,
      bearingDiffDeg,
      etaS: null,
      reason: `Hazard is beyond ${HAZARD_MAX_DISTANCE_M} m`,
    };
  }

  if (absDiff > HAZARD_MAX_BEARING_DIFF_DEG) {
    return {
      hazardId: hazard.id,
      type: hazard.type,
      relevant: false,
      distanceM,
      bearingDeg: bearing,
      bearingDiffDeg,
      etaS: null,
      reason: `Hazard is outside ±${HAZARD_MAX_BEARING_DIFF_DEG}° ahead`,
    };
  }

  if (ego.speedMs <= HAZARD_MIN_SPEED_MS) {
    return {
      hazardId: hazard.id,
      type: hazard.type,
      relevant: false,
      distanceM,
      bearingDeg: bearing,
      bearingDiffDeg,
      etaS: null,
      reason: `Vehicle speed is at or below ${HAZARD_MIN_SPEED_MS} m/s`,
    };
  }

  const etaS = distanceM / ego.speedMs;
  const label = hazard.type.replace(/_/g, " ");
  return {
    hazardId: hazard.id,
    type: hazard.type,
    relevant: true,
    distanceM,
    bearingDeg: bearing,
    bearingDiffDeg,
    etaS,
    reason: `${label} ${Math.round(distanceM)} m ahead (ETA ${etaS.toFixed(0)} s)`,
  };
}
