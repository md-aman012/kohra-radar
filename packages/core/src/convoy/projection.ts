/**
 * Fast local equirectangular projection and compass-angle helpers.
 * Reuses EARTH_RADIUS_M and roundToDecimals from Part 1 core.
 */

import { EARTH_RADIUS_M } from "../config.js";
import { roundToDecimals } from "../geo.js";
import type { LatLon } from "../types.js";
import { CONVOY_COORD_DECIMALS } from "./convoy-config.js";
import type { LocalPoint } from "./convoy-types.js";

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** Normalise any angle in degrees to [0, 360). */
export function normalizeAngleDeg(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

/** Smallest signed angle (target - reference) in (-180, 180]. */
export function signedAngleDiffDeg(targetDeg: number, referenceDeg: number): number {
  let diff = normalizeAngleDeg(targetDeg - referenceDeg);
  if (diff > 180) diff -= 360;
  return diff === -180 ? 180 : diff;
}

/** Unit vector in local (east, north) frame for a compass heading (0=N, 90=E). */
export function headingToUnitVector(headingDeg: number): { east: number; north: number } {
  const rad = headingDeg * DEG_TO_RAD;
  return {
    east: Math.sin(rad),
    north: Math.cos(rad),
  };
}

/**
 * Convert lat/lon to local metres (east, north) relative to origin using
 * equirectangular projection centred at origin.lat. Accurate to <0.1% across a
 * few kilometres at Patna latitude (~25.6° N).
 */
export function projectToLocalMeters(point: LatLon, origin: LatLon): LocalPoint {
  const dLat = (point.lat - origin.lat) * DEG_TO_RAD;
  const dLon = (point.lon - origin.lon) * DEG_TO_RAD;
  const cosLat = Math.cos(origin.lat * DEG_TO_RAD);
  return {
    eastM: dLon * EARTH_RADIUS_M * cosLat,
    northM: dLat * EARTH_RADIUS_M,
  };
}

/** Inverse of projectToLocalMeters. */
export function unprojectFromLocalMeters(local: LocalPoint, origin: LatLon): LatLon {
  const cosLat = Math.cos(origin.lat * DEG_TO_RAD);
  const dLat = local.northM / EARTH_RADIUS_M;
  const dLon = local.eastM / (EARTH_RADIUS_M * cosLat);
  return {
    lat: origin.lat + dLat * RAD_TO_DEG,
    lon: origin.lon + dLon * RAD_TO_DEG,
  };
}

/** Initial compass bearing in degrees [0, 360) from `from` to `to` (local tangent plane). */
export function bearingDeg(from: LatLon, to: LatLon): number {
  const local = projectToLocalMeters(to, from);
  return normalizeAngleDeg(Math.atan2(local.eastM, local.northM) * RAD_TO_DEG);
}

/** Round lat/lon to CONVOY_COORD_DECIMALS (~1.1 m) for storage minimisation. */
export function roundConvoyCoord(point: LatLon): LatLon {
  return {
    lat: roundToDecimals(point.lat, CONVOY_COORD_DECIMALS),
    lon: roundToDecimals(point.lon, CONVOY_COORD_DECIMALS),
  };
}
