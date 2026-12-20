import { describe, expect, it } from "vitest";
import {
  CITY,
  EARTH_RADIUS_M,
  GRID_COLS,
  GRID_ROWS,
  buildGrid,
  haversineMeters,
  interpolateForecastVisibility,
  isInsideBbox,
  roundCoord,
  roundToDecimals,
} from "../src/index.js";

describe("geo: haversine", () => {
  it("is zero for identical points", () => {
    expect(haversineMeters(CITY.center, CITY.center)).toBe(0);
  });

  it("matches one degree of longitude on the equator", () => {
    const d = haversineMeters({ lat: 0, lon: 0 }, { lat: 0, lon: 1 });
    expect(d).toBeCloseTo((EARTH_RADIUS_M * Math.PI) / 180, 4);
  });

  it("matches one degree of latitude anywhere", () => {
    const d = haversineMeters({ lat: 25.6, lon: 85.1 }, { lat: 26.6, lon: 85.1 });
    expect(d).toBeCloseTo((EARTH_RADIUS_M * Math.PI) / 180, 3);
  });

  it("is symmetric and gives sane Patna distances", () => {
    const a = CITY.center;
    const b = { lat: 25.6, lon: 85.15 };
    const d = haversineMeters(a, b);
    expect(d).toBeCloseTo(haversineMeters(b, a), 9);
    // ~656 m north + ~1244 m east => ~1.4 km
    expect(d).toBeGreaterThan(1300);
    expect(d).toBeLessThan(1500);
  });
});

describe("geo: bounding box and rounding", () => {
  const bbox = CITY.bbox;

  it("accepts points inside and on the boundary", () => {
    expect(isInsideBbox(CITY.center, bbox)).toBe(true);
    expect(isInsideBbox({ lat: bbox.south, lon: bbox.west }, bbox)).toBe(true);
    expect(isInsideBbox({ lat: bbox.north, lon: bbox.east }, bbox)).toBe(true);
  });

  it("accepts surrounding areas and rejects points outside the region", () => {
    expect(isInsideBbox({ lat: 25.5, lon: 85.14 }, bbox)).toBe(true);
    expect(isInsideBbox({ lat: 25.61, lon: 85.26 }, bbox)).toBe(true);
    expect(isInsideBbox({ lat: 25.44, lon: 85.14 }, bbox)).toBe(false);
    expect(isInsideBbox({ lat: 28.61, lon: 77.21 }, bbox)).toBe(false);
  });

  it("rounds coordinates to configured decimals", () => {
    expect(roundToDecimals(85.137649, 4)).toBe(85.1376);
    expect(roundToDecimals(25.59995, 4)).toBe(25.6);
    expect(roundCoord({ lat: 25.612345, lon: 85.123456 })).toEqual({
      lat: 25.6123,
      lon: 85.1235,
    });
  });
});

describe("geo: grid", () => {
  it("builds a 24x24 grid covering the city bbox", () => {
    const cells = buildGrid(CITY.bbox);
    expect(cells).toHaveLength(GRID_ROWS * GRID_COLS);
    expect(cells).toHaveLength(576);

    const first = cells[0]!;
    const last = cells[cells.length - 1]!;
    expect(first.row).toBe(0);
    expect(first.col).toBe(0);
    expect(first.index).toBe(0);
    expect(first.bbox.south).toBe(CITY.bbox.south);
    expect(first.bbox.west).toBe(CITY.bbox.west);
    expect(first.center.lat).toBeCloseTo(
      CITY.bbox.south + (CITY.bbox.north - CITY.bbox.south) / GRID_ROWS / 2,
      12,
    );
    expect(last.row).toBe(GRID_ROWS - 1);
    expect(last.col).toBe(GRID_COLS - 1);
    expect(last.index).toBe(GRID_ROWS * GRID_COLS - 1);
    expect(last.bbox.north).toBeCloseTo(CITY.bbox.north, 12);
    expect(last.bbox.east).toBeCloseTo(CITY.bbox.east, 12);
  });

  it("has contiguous non-overlapping cells with centres inside their bounds", () => {
    const cells = buildGrid(CITY.bbox, 4, 5);
    expect(cells).toHaveLength(20);
    for (const cell of cells) {
      expect(cell.center.lat).toBeGreaterThan(cell.bbox.south);
      expect(cell.center.lat).toBeLessThan(cell.bbox.north);
      expect(cell.center.lon).toBeGreaterThan(cell.bbox.west);
      expect(cell.center.lon).toBeLessThan(cell.bbox.east);
      expect(isInsideBbox(cell.center, CITY.bbox)).toBe(true);
    }
    // Cell (row=1, col=2) starts where (row=1, col=1) ends.
    const left = cells.find((c) => c.row === 1 && c.col === 1)!;
    const right = cells.find((c) => c.row === 1 && c.col === 2)!;
    expect(right.bbox.west).toBeCloseTo(left.bbox.east, 12);
    const below = cells.find((c) => c.row === 0 && c.col === 2)!;
    expect(right.bbox.south).toBeCloseTo(below.bbox.north, 12);
  });
});

describe("geo: forecast interpolation", () => {
  it("returns null without valid samples", () => {
    expect(interpolateForecastVisibility([], CITY.center)).toBeNull();
    expect(
      interpolateForecastVisibility([{ ...CITY.center, visibilityM: null }], CITY.center),
    ).toBeNull();
    expect(
      interpolateForecastVisibility([{ ...CITY.center, visibilityM: 0 }], CITY.center),
    ).toBeNull();
  });

  it("returns the sample value exactly at a sample point", () => {
    const samples = [
      { lat: 25.6, lon: 85.1, visibilityM: 120 },
      { lat: 25.7, lon: 85.2, visibilityM: 900 },
    ];
    expect(interpolateForecastVisibility(samples, { lat: 25.6, lon: 85.1 })).toBe(120);
  });

  it("weights nearer samples more heavily (IDW)", () => {
    const p1 = { lat: 25.6, lon: 85.1 };
    const p2 = { lat: 25.8, lon: 85.1 };
    const target = { lat: 25.62, lon: 85.1 };
    const samples = [
      { ...p1, visibilityM: 100 },
      { ...p2, visibilityM: 1000 },
    ];
    const value = interpolateForecastVisibility(samples, target)!;
    const d1 = haversineMeters(target, p1);
    const d2 = haversineMeters(target, p2);
    const w1 = 1 / d1 ** 2;
    const w2 = 1 / d2 ** 2;
    const expected = (w1 * 100 + w2 * 1000) / (w1 + w2);
    expect(value).toBeCloseTo(expected, 9);
    expect(value).toBeLessThan(300);
  });

  it("returns the common value when all valid samples agree and ignores nulls", () => {
    const samples = [
      { lat: 25.6, lon: 85.1, visibilityM: 250 },
      { lat: 25.7, lon: 85.2, visibilityM: 250 },
      { lat: 25.65, lon: 85.15, visibilityM: null },
      { lat: 25.66, lon: 85.16, visibilityM: -5 },
    ];
    expect(interpolateForecastVisibility(samples, { lat: 25.64, lon: 85.13 })).toBeCloseTo(250, 9);
  });
});
