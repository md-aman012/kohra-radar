import { EARTH_RADIUS_M } from "./config.js";
import { isInsideBbox } from "./geo.js";
import type { BBox, LatLon } from "./types.js";

// A rectangular coverage envelope includes the mainland and island groups.
// It is not a political boundary.
export const INDIA_COVERAGE: BBox = { south: 6.5, west: 68, north: 37.5, east: 97.5 };
export const TILE_DEGREES = 0.2;
export interface GeoTile {
  id: string;
  bbox: BBox;
  center: LatLon;
}

export function inIndiaCoverage(point: LatLon): boolean {
  return Number.isFinite(point.lat) && Number.isFinite(point.lon) &&
    isInsideBbox(point, INDIA_COVERAGE);
}

export function tileForPoint(point: LatLon): GeoTile {
  // Integer indices avoid floating point errors in the tile identifier.
  const row = Math.floor((point.lat + 1e-9) / TILE_DEGREES);
  const col = Math.floor((point.lon + 1e-9) / TILE_DEGREES);
  const south = Number((row * TILE_DEGREES).toFixed(4));
  const west = Number((col * TILE_DEGREES).toFixed(4));
  const north = Number((south + TILE_DEGREES).toFixed(4));
  const east = Number((west + TILE_DEGREES).toFixed(4));
  return {
    id: row + ":" + col,
    bbox: { south, west, north, east },
    center: { lat: (south + north) / 2, lon: (west + east) / 2 },
  };
}

/** Tiles intersecting a conservative rectangle around a point or tile. */
export function tilesNear(bounds: BBox, radiusM: number): GeoTile[] {
  const latPad = (radiusM / EARTH_RADIUS_M) * (180 / Math.PI);
  const maxAbsLat = Math.max(Math.abs(bounds.south - latPad), Math.abs(bounds.north + latPad));
  const lonPad = latPad / Math.max(0.01, Math.cos(maxAbsLat * Math.PI / 180));
  const startRow = Math.floor((bounds.south - latPad + 1e-9) / TILE_DEGREES);
  const endRow = Math.floor((bounds.north + latPad - 1e-9) / TILE_DEGREES);
  const startCol = Math.floor((bounds.west - lonPad + 1e-9) / TILE_DEGREES);
  const endCol = Math.floor((bounds.east + lonPad - 1e-9) / TILE_DEGREES);
  const tiles: GeoTile[] = [];
  for (let row = startRow; row <= endRow; row++) {
    for (let col = startCol; col <= endCol; col++) {
      tiles.push(tileForPoint({ lat: (row + 0.5) * TILE_DEGREES, lon: (col + 0.5) * TILE_DEGREES }));
    }
  }
  return tiles;
}

export function tilesAroundPoint(point: LatLon, radiusM: number): GeoTile[] {
  return tilesNear({ south: point.lat, north: point.lat, west: point.lon, east: point.lon }, radiusM);
}
