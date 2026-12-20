/**
 * Relative vehicle geometry, road-corridor classification and TTC calculation.
 * Pure functions, no I/O.
 */

import {
  ASSUMED_VEHICLE_LENGTH_M,
  MIN_CLOSING_SPEED_MS,
  ONCOMING_MIN_HEADING_DIFF_DEG,
  SAME_DIRECTION_MAX_HEADING_DIFF_DEG,
  SAME_ROAD_MAX_CROSS_TRACK_M,
} from "./convoy-config.js";
import type { RelativeState, VehicleRelation, VehicleState } from "./convoy-types.js";
import { headingToUnitVector, projectToLocalMeters, signedAngleDiffDeg } from "./projection.js";

/**
 * Compute relative position, velocity and relation of `other` with respect to `ego`.
 * Note: the ±20 m cross-track corridor cannot distinguish lanes, parallel carriageways
 * or flyovers at phone GPS accuracy (~3-10 m).
 */
export function computeRelativeState(ego: VehicleState, other: VehicleState): RelativeState {
  const pos = projectToLocalMeters(other, ego);
  const distanceM = Math.hypot(pos.eastM, pos.northM);

  const egoUnit = headingToUnitVector(ego.headingDeg);
  const otherUnit = headingToUnitVector(other.headingDeg);

  // Right-hand perpendicular to ego heading: (cos h, -sin h)
  const rightEast = egoUnit.north;
  const rightNorth = -egoUnit.east;

  const alongTrackM = pos.eastM * egoUnit.east + pos.northM * egoUnit.north;
  const crossTrackM = pos.eastM * rightEast + pos.northM * rightNorth;

  const headingDiffDeg = signedAngleDiffDeg(other.headingDeg, ego.headingDeg);
  const absHeadingDiffDeg = Math.abs(headingDiffDeg);

  const egoVelEast = ego.speedMs * egoUnit.east;
  const egoVelNorth = ego.speedMs * egoUnit.north;
  const otherVelEast = other.speedMs * otherUnit.east;
  const otherVelNorth = other.speedMs * otherUnit.north;

  const relVelEastMs = otherVelEast - egoVelEast;
  const relVelNorthMs = otherVelNorth - egoVelNorth;

  // Positive closingSpeedMs means ego is catching up to `other` along ego's heading.
  const closingSpeedMs = -(relVelEastMs * egoUnit.east + relVelNorthMs * egoUnit.north);

  const relation = classifyRelation(alongTrackM, crossTrackM, absHeadingDiffDeg);

  return {
    eastM: pos.eastM,
    northM: pos.northM,
    distanceM,
    alongTrackM,
    crossTrackM,
    headingDiffDeg,
    absHeadingDiffDeg,
    relVelEastMs,
    relVelNorthMs,
    closingSpeedMs,
    relation,
  };
}

function classifyRelation(
  alongTrackM: number,
  crossTrackM: number,
  absHeadingDiffDeg: number,
): VehicleRelation {
  if (absHeadingDiffDeg > ONCOMING_MIN_HEADING_DIFF_DEG) {
    return "oncoming";
  }
  if (
    absHeadingDiffDeg < SAME_DIRECTION_MAX_HEADING_DIFF_DEG &&
    Math.abs(crossTrackM) < SAME_ROAD_MAX_CROSS_TRACK_M
  ) {
    return alongTrackM > 0 ? "same_dir_ahead" : "same_dir_behind";
  }
  return "adjacent_or_cross";
}

/**
 * Compute bumper-to-bumper gap and time-to-collision (TTC) for a same-direction lead vehicle.
 * Returns null TTC when closing speed is <= MIN_CLOSING_SPEED_MS (0.5 m/s).
 */
export function computeTtc(
  alongTrackM: number,
  closingSpeedMs: number,
  vehicleLengthM: number = ASSUMED_VEHICLE_LENGTH_M,
): { gapM: number; ttcS: number | null } {
  const gapM = alongTrackM - vehicleLengthM;
  if (closingSpeedMs <= MIN_CLOSING_SPEED_MS) {
    return { gapM, ttcS: null };
  }
  if (gapM <= 0) {
    return { gapM, ttcS: 0 };
  }
  return { gapM, ttcS: gapM / closingSpeedMs };
}
