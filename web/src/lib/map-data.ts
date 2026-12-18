/** Pure helpers that turn fog cells into MapLibre GeoJSON and hit-test map taps. */

import {
  CITY,
  GRID_COLS,
  GRID_ROWS,
  type BBox,
  type ConfidenceLevel,
  type FogCell,
  type FogResponse,
  type VisibilityCategory,
} from "@kohra/core";
import type { Feature, FeatureCollection, Polygon } from "geojson";

export const CATEGORY_ORDER: readonly VisibilityCategory[] = [
  "very_dense",
  "dense",
  "moderate",
  "shallow",
  "mist",
  "clear",
];

/**
 * Colour-blind-safe, viridis-like palette: dark purple (very dense) through teal
 * and green to yellow (clear). Opacity/hatching communicates confidence separately.
 */
export const CATEGORY_FILL_COLORS: Record<VisibilityCategory, string> = {
  very_dense: "#440154",
  dense: "#414487",
  moderate: "#2a788e",
  shallow: "#22a884",
  mist: "#7ad151",
  clear: "#fde725",
};

export const CONFIDENCE_FILL_OPACITY: Record<ConfidenceLevel, number> = {
  high: 0.9,
  medium: 0.62,
  low: 0.32,
};

export interface CellFeatureProperties {
  index: number;
  category: VisibilityCategory;
  level: ConfidenceLevel;
}

export type CellFeature = Feature<Polygon, CellFeatureProperties>;
export type CellFeatureCollection = FeatureCollection<Polygon, CellFeatureProperties>;

export function cellPolygon(cell: FogCell): Polygon {
  const { south, west, north, east } = cell.bbox;
  return {
    type: "Polygon",
    coordinates: [
      [
        [west, south],
        [east, south],
        [east, north],
        [west, north],
        [west, south],
      ],
    ],
  };
}

export function cellFeature(cell: FogCell): CellFeature {
  return {
    type: "Feature",
    geometry: cellPolygon(cell),
    properties: {
      index: cell.index,
      category: cell.category,
      level: cell.level,
    },
  };
}

export function cellsFeatureCollection(cells: readonly FogCell[]): CellFeatureCollection {
  return { type: "FeatureCollection", features: cells.map(cellFeature) };
}

export function selectedFeature(cell: FogCell | null): CellFeatureCollection {
  return { type: "FeatureCollection", features: cell === null ? [] : [cellFeature(cell)] };
}

/** Row 0 is southernmost, col 0 westernmost, matching buildGrid in @kohra/core. */
export function cellIndexAtPoint(
  lat: number,
  lon: number,
  bbox: BBox = CITY.bbox,
  rows: number = GRID_ROWS,
  cols: number = GRID_COLS,
): number | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (!(rows > 0) || !(cols > 0)) return null;
  if (lat < bbox.south || lat > bbox.north || lon < bbox.west || lon > bbox.east) return null;

  const row = Math.min(
    rows - 1,
    Math.max(0, Math.floor(((lat - bbox.south) / (bbox.north - bbox.south)) * rows)),
  );
  const col = Math.min(
    cols - 1,
    Math.max(0, Math.floor(((lon - bbox.west) / (bbox.east - bbox.west)) * cols)),
  );
  return row * cols + col;
}

/** Find the fog cell containing a tap, or null when the tap is outside the city. */
export function cellAtPoint(fog: FogResponse, lat: number, lon: number): FogCell | null {
  const index = cellIndexAtPoint(lat, lon, fog.city.bbox, fog.grid.rows, fog.grid.cols);
  if (index === null) return null;
  return fog.cells.find((cell) => cell.index === index) ?? null;
}
