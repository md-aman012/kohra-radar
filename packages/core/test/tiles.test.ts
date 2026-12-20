import { describe, expect, it } from "vitest";
import { inIndiaCoverage, isInsideBbox, tileForPoint, tilesAroundPoint, tilesNear } from "../src/index.js";

describe("India coverage tiles", () => {
  it("covers mainland cities and island groups", () => {
    for (const point of [
      { lat: 28.6139, lon: 77.209 }, { lat: 19.076, lon: 72.8777 },
      { lat: 13.0827, lon: 80.2707 }, { lat: 11.6234, lon: 92.7265 },
    ]) {
      expect(inIndiaCoverage(point)).toBe(true);
      expect(isInsideBbox(point, tileForPoint(point).bbox)).toBe(true);
    }
    expect(inIndiaCoverage({ lat: 51.5, lon: -0.12 })).toBe(false);
    expect(inIndiaCoverage({ lat: NaN, lon: 77 })).toBe(false);
  });
  it("includes neighbouring tiles at a boundary", () => {
    const point = { lat: 28.2, lon: 77.2 };
    const tiles = tilesAroundPoint(point, 5000);
    expect(new Set(tiles.map((tile) => tile.id)).size).toBe(tiles.length);
    expect(tiles.map((tile) => tile.id)).toContain(tileForPoint({ lat: 28.19, lon: 77.19 }).id);
    expect(tiles.map((tile) => tile.id)).toContain(tileForPoint({ lat: 28.21, lon: 77.21 }).id);
    expect(tilesNear(tileForPoint(point).bbox, 5000).length).toBeGreaterThan(1);
  });
});
