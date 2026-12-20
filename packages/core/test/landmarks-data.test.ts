import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CITY,
  GRID_COLS,
  GRID_ROWS,
  LADDER_BANDS_M,
  LADDER_MIN_LANDMARKS,
  buildGrid,
  selectLandmarksForLadder,
  type Landmark,
  type LandmarkType,
  type LatLon,
} from "../src/index.js";

/**
 * Guards the committed Phase 2 artifact (data/landmarks/patna.json) produced by
 * `npm run fetch-landmarks` from the cached OpenStreetMap Overpass response.
 */
const LANDMARKS = JSON.parse(
  readFileSync(new URL("../../../data/landmarks/patna.json", import.meta.url), "utf8"),
) as Landmark[];

const KNOWN_TYPES = new Set<LandmarkType>([
  "water_tower",
  "tower",
  "chimney",
  "mast",
  "place_of_worship",
  "railway_station",
  "bridge",
  "building",
  "other",
]);

const SANITY_POINTS: Array<{ label: string; point: LatLon; mode: "landmark" | "generic" }> = [
  { label: "dense centre", point: { lat: 25.615, lon: 85.14 }, mode: "landmark" },
  { label: "Ganga riverside", point: { lat: 25.63, lon: 85.172 }, mode: "generic" },
  { label: "south-west outskirt", point: { lat: 25.57, lon: 85.065 }, mode: "generic" },
];

describe("committed Patna landmarks", () => {
  it("has a useful number of landmarks across multiple types", () => {
    expect(LANDMARKS.length).toBeGreaterThanOrEqual(150);
    const types = new Set(LANDMARKS.map((landmark) => landmark.type));
    for (const expected of [
      "place_of_worship",
      "railway_station",
      "bridge",
      "building",
      "tower",
      "mast",
      "water_tower",
    ] as const) {
      expect(types.has(expected)).toBe(true);
    }
  });

  it("has unique, stable OSM IDs and non-empty names", () => {
    const ids = new Set<string>();
    for (const landmark of LANDMARKS) {
      expect(landmark.id).toMatch(/^(node|way|relation)-\d+$/);
      expect(ids.has(landmark.id)).toBe(false);
      ids.add(landmark.id);
      expect(landmark.name.trim().length).toBeGreaterThan(0);
      expect(KNOWN_TYPES.has(landmark.type)).toBe(true);
    }
    expect(ids.size).toBe(LANDMARKS.length);
  });

  it("keeps every landmark inside the Patna bbox with sane prominence", () => {
    for (const landmark of LANDMARKS) {
      expect(Number.isFinite(landmark.lat)).toBe(true);
      expect(Number.isFinite(landmark.lon)).toBe(true);
      expect(landmark.lat).toBeGreaterThanOrEqual(CITY.bbox.south);
      expect(landmark.lat).toBeLessThanOrEqual(CITY.bbox.north);
      expect(landmark.lon).toBeGreaterThanOrEqual(CITY.bbox.west);
      expect(landmark.lon).toBeLessThanOrEqual(CITY.bbox.east);
      expect(landmark.prominence).toBeGreaterThanOrEqual(0);
      expect(landmark.prominence).toBeLessThanOrEqual(1);
    }
  });

  it("produces the expected sanity-check modes at the three Patna points", () => {
    for (const { label, point, mode } of SANITY_POINTS) {
      const result = selectLandmarksForLadder(point, LANDMARKS);
      expect(result.mode, label).toBe(mode);
      if (mode === "landmark") {
        expect(result.items.length).toBeGreaterThanOrEqual(LADDER_MIN_LANDMARKS);
        expect(result.items.length).toBeLessThanOrEqual(LADDER_BANDS_M.length);
      } else {
        expect(result.items.length).toBeLessThan(LADDER_MIN_LANDMARKS);
      }
      for (const item of result.items) {
        expect(item.distanceM).toBeGreaterThan(0);
        expect(item.distanceM).toBeLessThanOrEqual(2000);
      }
    }
  });

  it("covers roughly a third of the original city grid with landmark ladders", () => {
    const originalCityBbox = { south: 25.55, west: 85.05, north: 25.66, east: 85.2 };
    const cells = buildGrid(originalCityBbox);
    expect(cells).toHaveLength(GRID_ROWS * GRID_COLS);
    const landmarkCells = cells.filter(
      (cell) => selectLandmarksForLadder(cell.center, LANDMARKS).mode === "landmark",
    ).length;
    const percent = (100 * landmarkCells) / cells.length;
    expect(percent).toBeGreaterThan(25);
    expect(percent).toBeLessThan(50);
    expect(selectLandmarksForLadder({ lat: 25.7, lon: 85.3 }, LANDMARKS).mode).toBe("generic");
  });
});
