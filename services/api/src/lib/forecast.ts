/** Open-Meteo visibility forecast fetch + parsing for the Bayesian prior. */

import {
  CITY,
  FORECAST_API_URL,
  FORECAST_FETCH_DAYS,
  FORECAST_PROVIDER,
  FORECAST_REQUEST_TIMEOUT_MS,
  FORECAST_SAMPLE_GRID_SIZE,
  type BBox,
  type ForecastSample,
  type GeoTile,
  type LatLon,
} from "@kohra/core";
import type { StoredForecast } from "./repository.js";

const HOUR_MS = 3_600_000;
const USER_AGENT = "KohraRadar/0.1 (visibility forecast)";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Centres of a gridSize x gridSize sub-grid across the city bbox.
 * Default 3x3 => 9 forecast samples, interpolated to 24x24 cells by IDW.
 */
export function buildForecastSamplePoints(
  bbox: BBox = CITY.bbox,
  gridSize: number = FORECAST_SAMPLE_GRID_SIZE,
): LatLon[] {
  if (!Number.isInteger(gridSize) || gridSize < 1) {
    throw new Error("gridSize must be a positive integer");
  }
  const latSpan = bbox.north - bbox.south;
  const lonSpan = bbox.east - bbox.west;
  const points: LatLon[] = [];
  for (let row = 0; row < gridSize; row++) {
    for (let col = 0; col < gridSize; col++) {
      const lat = bbox.south + ((row + 0.5) / gridSize) * latSpan;
      const lon = bbox.west + ((col + 0.5) / gridSize) * lonSpan;
      points.push({ lat: Number(lat.toFixed(5)), lon: Number(lon.toFixed(5)) });
    }
  }
  return points;
}

export function buildOpenMeteoUrl(points: readonly LatLon[]): string {
  const url = new URL(FORECAST_API_URL);
  url.searchParams.set("latitude", points.map((p) => p.lat.toFixed(5)).join(","));
  url.searchParams.set("longitude", points.map((p) => p.lon.toFixed(5)).join(","));
  url.searchParams.set("hourly", "visibility");
  url.searchParams.set("forecast_days", String(FORECAST_FETCH_DAYS));
  url.searchParams.set("timezone", "UTC");
  return url.toString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOpenMeteoTimeMs(value: unknown): number | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const hasZone = /(?:[zZ]|[+-]\d\d:?\d\d)$/.test(value);
  const ms = Date.parse(hasZone ? value : `${value}Z`);
  return Number.isFinite(ms) ? ms : null;
}

function visibilityAtHour(location: unknown, targetHourMs: number): number | null {
  if (!isRecord(location)) return null;
  const hourly = location.hourly;
  if (!isRecord(hourly)) return null;
  const times = hourly.time;
  const values = hourly.visibility;
  if (!Array.isArray(times) || !Array.isArray(values) || times.length !== values.length) {
    return null;
  }

  let bestIndex = -1;
  let bestDiff = Infinity;
  for (let i = 0; i < times.length; i++) {
    const ms = parseOpenMeteoTimeMs(times[i]);
    if (ms === null) continue;
    const diff = Math.abs(ms - targetHourMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIndex = i;
    }
  }
  if (bestIndex < 0) return null;
  // Only accept an hour close to the requested one (the fetch spans two UTC days).
  if (bestDiff > HOUR_MS) return null;

  const value = values[bestIndex];
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

/** Parse an Open-Meteo multi-location `hourly=visibility` response into forecast samples. */
export function parseOpenMeteoResponse(
  payload: unknown,
  points: readonly LatLon[],
  nowMs: number,
): StoredForecast {
  const locations = Array.isArray(payload) ? payload : [payload];
  if (locations.length !== points.length) {
    throw new Error(
      `Open-Meteo returned ${locations.length} location(s) for ${points.length} requested point(s)`,
    );
  }
  const targetHourMs = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
  const samples: ForecastSample[] = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i] as LatLon;
    const visibilityM = visibilityAtHour(locations[i], targetHourMs);
    if (visibilityM !== null) {
      samples.push({ lat: point.lat, lon: point.lon, visibilityM });
    }
  }
  if (samples.length === 0) {
    throw new Error("Open-Meteo response contained no usable visibility values");
  }
  return { fetchedAtMs: nowMs, provider: FORECAST_PROVIDER, samples };
}

/** Fetch current-hour visibility at the Patna sample points and parse it. */
export async function fetchOpenMeteoForecast(
  nowMs: number,
  fetchImpl: FetchLike = fetch,
  bbox: BBox = CITY.bbox,
  gridSize = FORECAST_SAMPLE_GRID_SIZE,
  timeoutMs = FORECAST_REQUEST_TIMEOUT_MS,
): Promise<StoredForecast> {
  const points = buildForecastSamplePoints(bbox, gridSize);
  const url = buildOpenMeteoUrl(points);
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Open-Meteo request failed with HTTP ${response.status}`);
  }
  const payload: unknown = await response.json();
  return parseOpenMeteoResponse(payload, points, nowMs);
}

/** Fetch one coarse forecast sample for the requested tile on demand. */
export function fetchTileForecast(nowMs: number, tile: GeoTile): Promise<StoredForecast> {
  return fetchOpenMeteoForecast(nowMs, fetch, tile.bbox, 1, 3000);
}
