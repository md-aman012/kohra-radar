/**
 * Pure Convoy Guard helpers for rotating vehicle ID, heading-up radar projection,
 * and plain-language risk / alert formatting.
 */

import { CONVOY_VEHICLE_ID_ROTATE_MIN } from "@kohra/core";

export interface RotatingVehicleId {
  id: string;
  createdAtMs: number;
}

const ROTATE_MS = CONVOY_VEHICLE_ID_ROTATE_MIN * 60_000;

export function generateVehicleId(prefix: string = "veh"): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}-${hex}`;
}

/** Return the existing ID if still within the 15-minute window, else rotate. */
export function ensureRotatingVehicleId(
  current: RotatingVehicleId | null,
  nowMs: number,
  prefix: string = "veh",
  rotateMs: number = ROTATE_MS,
): RotatingVehicleId {
  if (current !== null && nowMs - current.createdAtMs < rotateMs) {
    return current;
  }
  return { id: generateVehicleId(prefix), createdAtMs: nowMs };
}

/**
 * Project a vehicle's ego-relative (alongTrackM, crossTrackM) position onto
 * heading-up radar canvas coordinates (ego centred, ahead = up = negative Y).
 */
export function projectToRadarCanvas(input: {
  alongTrackM: number;
  crossTrackM: number;
  maxRangeM: number;
  radiusPx: number;
  centerX: number;
  centerY: number;
}): { x: number; y: number; clamped: boolean } {
  const { alongTrackM, crossTrackM, maxRangeM, radiusPx, centerX, centerY } = input;
  const distM = Math.hypot(alongTrackM, crossTrackM);
  const scale = radiusPx / Math.max(1, maxRangeM);
  let dx = crossTrackM * scale;
  let dy = -alongTrackM * scale;
  let clamped = false;
  if (distM > maxRangeM) {
    const k = maxRangeM / distM;
    dx *= k;
    dy *= k;
    clamped = true;
  }
  return { x: centerX + dx, y: centerY + dy, clamped };
}

export function riskColorHex(level: "none" | "caution" | "warning" | "critical"): string {
  switch (level) {
    case "critical":
      return "#ef4444";
    case "warning":
      return "#f97316";
    case "caution":
      return "#facc15";
    default:
      return "#38bdf8";
  }
}

export function formatRadarSpeedKmh(speedMs: number): string {
  return `${Math.round(Math.max(0, speedMs) * 3.6)} km/h`;
}
