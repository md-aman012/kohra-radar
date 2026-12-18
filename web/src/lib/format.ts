/** Browser formatting helpers for distances, visibility intervals, ages and confidence. */

import { MS_PER_MINUTE, clamp } from "@kohra/core";

export interface UnitWords {
  readonly m: string;
  readonly km: string;
}

export const EN_UNITS: UnitWords = { m: "m", km: "km" };

function formatKilometres(km: number, units: UnitWords): string {
  if (km >= 10) return `${Math.round(km)} ${units.km}`;
  const rounded = Math.round(km * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)} ${units.km}`;
}

/**
 * Human-friendly visibility distance: 23 m, 320 m, 1.5 km, 12 km.
 * Below 1 km values of 100 m+ are rounded to the nearest 10 m.
 */
export function formatVisibility(metres: number, units: UnitWords = EN_UNITS): string {
  if (!Number.isFinite(metres) || metres <= 0) return `0 ${units.m}`;
  if (metres < 100) return `${Math.round(metres)} ${units.m}`;
  if (metres < 1000) {
    const rounded = Math.round(metres / 10) * 10;
    if (rounded >= 1000) return `1 ${units.km}`;
    return `${rounded} ${units.m}`;
  }
  return formatKilometres(metres / 1000, units);
}

/** Distance shown next to a landmark on the ladder (same rounding as visibility). */
export function formatDistance(metres: number, units: UnitWords = EN_UNITS): string {
  return formatVisibility(metres, units);
}

export interface BandLabelWords {
  underValue: (value: string) => string;
  orMoreValue: (value: string) => string;
}

/** Label for a [minM, maxM] visibility interval, e.g. "Under 50 m", "100–200 m", "2 km or more". */
export function formatBandLabel(
  minM: number,
  maxM: number | null,
  words: BandLabelWords,
  units: UnitWords = EN_UNITS,
): string {
  const lower = Math.max(0, minM);
  const upper = maxM === null ? null : formatVisibility(maxM, units);
  if (lower <= 0 && upper !== null) return words.underValue(upper);
  const lowerText = formatVisibility(lower, units);
  if (upper === null) return words.orMoreValue(lowerText);
  return `${lowerText}–${upper}`;
}

/** Whole minutes elapsed since a timestamp, clamped at zero for clock skew. */
export function elapsedMinutes(sinceMs: number, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - sinceMs) / MS_PER_MINUTE));
}

/** Age from the API is a float; show completed minutes. */
export function ageMinutes(ageMin: number): number {
  if (!Number.isFinite(ageMin) || ageMin <= 0) return 0;
  return Math.floor(ageMin);
}

/** 0..1 confidence rendered as a whole percentage. */
export function formatConfidencePercent(confidence: number): string {
  return `${Math.round(clamp(confidence, 0, 1) * 100)}%`;
}

/** Report weight for the explainability list. */
export function formatWeight(weight: number): string {
  return weight.toFixed(2);
}

/** "25.615° N, 85.142° E" for cell coordinates. */
export function formatLatLon(
  lat: number,
  lon: number,
): { lat: string; lon: string; combined: string } {
  const latHemisphere = lat >= 0 ? "N" : "S";
  const lonHemisphere = lon >= 0 ? "E" : "W";
  const latText = `${Math.abs(lat).toFixed(3)}° ${latHemisphere}`;
  const lonText = `${Math.abs(lon).toFixed(3)}° ${lonHemisphere}`;
  return { lat: latText, lon: lonText, combined: `${latText}, ${lonText}` };
}
