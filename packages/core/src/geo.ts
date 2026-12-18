/** Pure geographic helpers: distances, bbox checks, grid and forecast interpolation. */

import {
  COORD_DECIMALS,
  EARTH_RADIUS_M,
  FORECAST_INTERP_POWER,
  GRID_COLS,
  GRID_ROWS,
} from "./config.js";
import type { BBox, LatLon } from "./types.js";

const DEG_TO_RAD = Math.PI / 180;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Great-circle distance in metres (haversine formula). */
export function haversineMeters(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLon = (b.lon - a.lon) * DEG_TO_RAD;
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;

  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;

  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** True when lat/lon lies inside (or on the edge of) the bounding box. */
export function isInsideBbox(point: LatLon, bbox: BBox): boolean {
  return (
    point.lat >= bbox.south &&
    point.lat <= bbox.north &&
    point.lon >= bbox.west &&
    point.lon <= bbox.east
  );
}

/** Round a coordinate or distance to a fixed number of decimal places. */
export function roundToDecimals(value: number, decimals: number = COORD_DECIMALS): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Round a lat/lon to COORD_DECIMALS for storage (PII minimisation). */
export function roundCoord(point: LatLon): LatLon {
  return { lat: roundToDecimals(point.lat), lon: roundToDecimals(point.lon) };
}

export interface GridCell {
  index: number;
  row: number;
  col: number;
  center: LatLon;
  bbox: BBox;
}

/**
 * Split a bbox into rows x cols rectangular cells. Row 0 is the southernmost row,
 * col 0 the westernmost column. Cell centres are the cell midpoints.
 */
export function buildGrid(
  bbox: BBox,
  rows: number = GRID_ROWS,
  cols: number = GRID_COLS,
): GridCell[] {
  const cells: GridCell[] = [];
  const latStep = (bbox.north - bbox.south) / rows;
  const lonStep = (bbox.east - bbox.west) / cols;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const south = bbox.south + row * latStep;
      const north = south + latStep;
      const west = bbox.west + col * lonStep;
      const east = west + lonStep;
      cells.push({
        index: row * cols + col,
        row,
        col,
        center: { lat: (south + north) / 2, lon: (west + east) / 2 },
        bbox: { south, west, north, east },
      });
    }
  }

  return cells;
}

export interface ForecastSample extends LatLon {
  visibilityM: number | null;
}

/**
 * Inverse-distance-weighted interpolation of forecast visibility at a target point.
 * Returns null when no sample has a valid (finite, positive) visibility.
 */
export function interpolateForecastVisibility(
  samples: readonly ForecastSample[],
  target: LatLon,
): number | null {
  let weightedSum = 0;
  let weightTotal = 0;

  for (const sample of samples) {
    if (sample.visibilityM === null || !Number.isFinite(sample.visibilityM)) continue;
    if (sample.visibilityM <= 0) continue;

    const distance = haversineMeters(target, sample);
    if (distance === 0) return sample.visibilityM;

    const weight = 1 / distance ** FORECAST_INTERP_POWER;
    weightedSum += weight * sample.visibilityM;
    weightTotal += weight;
  }

  return weightTotal > 0 ? weightedSum / weightTotal : null;
}
