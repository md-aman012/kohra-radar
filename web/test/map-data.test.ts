import { describe, expect, it } from "vitest";
import { CITY } from "@kohra/core";
import {
  CATEGORY_FILL_COLORS,
  CATEGORY_ORDER,
  CONFIDENCE_FILL_OPACITY,
  cellAtPoint,
  cellFeature,
  cellIndexAtPoint,
  cellPolygon,
  cellsFeatureCollection,
  selectedFeature,
} from "../src/lib/map-data.js";
import { fogFixture } from "./fixtures.js";

describe("palette", () => {
  it("has a distinct colour-blind-safe colour for every category", () => {
    expect(new Set(CATEGORY_ORDER).size).toBe(6);
    const colours = CATEGORY_ORDER.map((category) => CATEGORY_FILL_COLORS[category]);
    expect(new Set(colours).size).toBe(6);
    for (const colour of colours) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("fades lower confidence monotonically", () => {
    expect(CONFIDENCE_FILL_OPACITY.high).toBeGreaterThan(CONFIDENCE_FILL_OPACITY.medium);
    expect(CONFIDENCE_FILL_OPACITY.medium).toBeGreaterThan(CONFIDENCE_FILL_OPACITY.low);
    for (const value of Object.values(CONFIDENCE_FILL_OPACITY)) {
      expect(value).toBeGreaterThan(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });
});

describe("cellIndexAtPoint", () => {
  const { bbox } = CITY;

  it("maps corners to the first and last row-major cells", () => {
    expect(cellIndexAtPoint(bbox.south, bbox.west)).toBe(0);
    expect(cellIndexAtPoint(bbox.north, bbox.east)).toBe(24 * 24 - 1);
  });

  it("maps a point to its row-major cell", () => {
    const southWestOfSecondRow = bbox.south + (1.5 / 24) * (bbox.north - bbox.south);
    const east = bbox.west + 0.99 * (bbox.east - bbox.west);
    expect(cellIndexAtPoint(southWestOfSecondRow, east)).toBe(24 + 23);

    const row = 12;
    const col = 5;
    const lat = bbox.south + ((row + 0.5) / 24) * (bbox.north - bbox.south);
    const lon = bbox.west + ((col + 0.5) / 24) * (bbox.east - bbox.west);
    expect(cellIndexAtPoint(lat, lon)).toBe(row * 24 + col);
  });

  it("respects custom grid dimensions", () => {
    const lat = bbox.south + 0.5 * (bbox.north - bbox.south);
    const lon = bbox.west + 0.25 * (bbox.east - bbox.west);
    expect(cellIndexAtPoint(lat, lon, bbox, 4, 8)).toBe(2 * 8 + 2);
  });

  it("returns null outside the city and for invalid input", () => {
    expect(cellIndexAtPoint(bbox.south - 0.0001, bbox.west + 0.01)).toBeNull();
    expect(cellIndexAtPoint(bbox.north + 0.01, bbox.west + 0.01)).toBeNull();
    expect(cellIndexAtPoint(bbox.south + 0.01, bbox.west - 0.01)).toBeNull();
    expect(cellIndexAtPoint(bbox.south + 0.01, bbox.east + 0.01)).toBeNull();
    expect(cellIndexAtPoint(Number.NaN, bbox.west + 0.01)).toBeNull();
    expect(cellIndexAtPoint(bbox.south + 0.01, bbox.west + 0.01, bbox, 0, 24)).toBeNull();
    expect(cellIndexAtPoint(bbox.south + 0.01, bbox.west + 0.01, bbox, 24, -1)).toBeNull();
  });
});

describe("cellAtPoint", () => {
  const fog = fogFixture();

  it("finds the fog cell containing a point", () => {
    const cell = fog.cells[0];
    expect(cell).toBeDefined();
    if (cell === undefined) return;
    expect(cellAtPoint(fog, cell.center.lat, cell.center.lon)?.index).toBe(cell.index);
  });

  it("returns null outside the city or when the cell is absent from the payload", () => {
    expect(cellAtPoint(fog, 28.6, 77.2)).toBeNull();
    expect(cellAtPoint(fog, CITY.bbox.north, CITY.bbox.east)).toBeNull();
  });
});

describe("GeoJSON features", () => {
  const cell = fogFixture().cells[0];
  if (cell === undefined) throw new Error("fixture cell missing");

  it("builds a closed clockwise polygon from the cell bbox", () => {
    const polygon = cellPolygon(cell);
    expect(polygon.type).toBe("Polygon");
    expect(polygon.coordinates).toHaveLength(1);
    const ring = polygon.coordinates[0];
    expect(ring).toEqual([
      [cell.bbox.west, cell.bbox.south],
      [cell.bbox.east, cell.bbox.south],
      [cell.bbox.east, cell.bbox.north],
      [cell.bbox.west, cell.bbox.north],
      [cell.bbox.west, cell.bbox.south],
    ]);
  });

  it("carries the properties needed for colour, opacity and hatch styling", () => {
    const feature = cellFeature(cell);
    expect(feature.type).toBe("Feature");
    expect(feature.properties).toEqual({
      index: cell.index,
      category: "moderate",
      level: "high",
    });
  });

  it("builds collections for all cells and the selected cell", () => {
    const fog = fogFixture();
    const all = cellsFeatureCollection(fog.cells);
    expect(all.type).toBe("FeatureCollection");
    expect(all.features).toHaveLength(1);
    expect(cellsFeatureCollection([]).features).toEqual([]);
    expect(selectedFeature(cell).features).toHaveLength(1);
    expect(selectedFeature(null).features).toEqual([]);
  });
});
