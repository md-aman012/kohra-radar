/**
 * Pure polyline corridor geometry helpers for Convoy Guard simulation & demo mode.
 * Reuses haversineMeters and bearingDeg from Part 1 / Convoy core.
 */

import { haversineMeters } from "../geo.js";
import type { LatLon } from "../types.js";
import { bearingDeg, normalizeAngleDeg } from "./projection.js";

/**
 * Fallback ~5.5 km Patna east-west highway corridor with a gentle bend (SIMULATED).
 * Matches data/corridor/patna-corridor.json.
 */
export const PATNA_SIM_CORRIDOR: readonly LatLon[] = [
  { lat: 25.622, lon: 85.105 },
  { lat: 25.6223, lon: 85.118 },
  { lat: 25.6232, lon: 85.13 },
  { lat: 25.6254, lon: 85.14 },
  { lat: 25.6262, lon: 85.15 },
  { lat: 25.626, lon: 85.16 },
];

export interface CorridorMetric {
  points: readonly LatLon[];
  cumDistM: number[];
  totalLengthM: number;
}

export function buildCorridorMetric(points: readonly LatLon[]): CorridorMetric {
  if (points.length < 2) {
    throw new Error("Corridor polyline requires at least 2 points");
  }
  const cumDistM: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    total += haversineMeters(prev, curr);
    cumDistM.push(total);
  }
  return { points, cumDistM, totalLengthM: total };
}

export interface CorridorSample extends LatLon {
  headingDeg: number;
  distanceM: number;
}

/**
 * Sample position and compass heading along a corridor polyline at `distanceM`.
 * Wraps cleanly modulo totalLengthM. If `direction === -1`, heading is reversed 180°.
 */
export function sampleCorridor(
  corridor: CorridorMetric,
  distanceM: number,
  direction: 1 | -1 = 1,
): CorridorSample {
  const len = corridor.totalLengthM;
  const wrapped = ((distanceM % len) + len) % len;

  let segIdx = 0;
  for (let i = 1; i < corridor.cumDistM.length; i++) {
    if (wrapped <= (corridor.cumDistM[i] ?? len)) {
      segIdx = i - 1;
      break;
    }
  }

  const start = corridor.points[segIdx]!;
  const end = corridor.points[segIdx + 1]!;
  const d0 = corridor.cumDistM[segIdx] ?? 0;
  const d1 = corridor.cumDistM[segIdx + 1] ?? len;
  const segLen = Math.max(1e-6, d1 - d0);
  const t = Math.min(1, Math.max(0, (wrapped - d0) / segLen));

  const forwardHeading = bearingDeg(start, end);
  return {
    lat: start.lat + (end.lat - start.lat) * t,
    lon: start.lon + (end.lon - start.lon) * t,
    headingDeg: direction === 1 ? forwardHeading : normalizeAngleDeg(forwardHeading + 180),
    distanceM: wrapped,
  };
}

/** Seeded PRNG (mulberry32) for reproducible simulations. */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Standard normal sample via Box-Muller transform. */
export function nextGaussian(rng: () => number): number {
  const u1 = Math.max(1e-9, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
