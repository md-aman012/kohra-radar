import { describe, expect, it } from "vitest";
import { FUSION_BIN_EDGE_COUNT, FUSION_MAX_VIS_M, FUSION_MIN_VIS_M } from "@kohra/core";
import {
  distributionMax,
  stepAreaPath,
  stepLinePath,
  valueToX,
  type StepChartGeometry,
} from "../src/lib/chart.js";

const GEOMETRY: StepChartGeometry = { x0: 0, x1: 100, yBase: 100, yTop: 0, max: 1 };

function logEdges(count = FUSION_BIN_EDGE_COUNT): number[] {
  const ratio = FUSION_MAX_VIS_M / FUSION_MIN_VIS_M;
  return Array.from(
    { length: count },
    (_, index) => FUSION_MIN_VIS_M * Math.pow(ratio, index / (count - 1)),
  );
}

describe("distributionMax", () => {
  it("finds the largest finite mass across distributions", () => {
    expect(distributionMax([0.1, 0.5], [0.2, 0.25])).toBe(0.5);
    expect(distributionMax([0.02], [0.9, 0.05])).toBe(0.9);
    expect(distributionMax([], [])).toBe(1);
    expect(distributionMax([0, 0], [0])).toBe(1);
  });

  it("ignores non-finite and negative values", () => {
    expect(distributionMax([Number.NaN, Number.POSITIVE_INFINITY, -3, 0.2])).toBe(0.2);
    expect(distributionMax([Number.NaN])).toBe(1);
  });
});

describe("step paths", () => {
  it("draws a filled step area from the baseline and back", () => {
    expect(stepAreaPath([1, 0.5], GEOMETRY)).toBe(
      "M 0 100 L 0 0 L 50 0 L 50 50 L 100 50 L 100 100 Z",
    );
  });

  it("draws a step line for a single bin", () => {
    expect(stepAreaPath([1], GEOMETRY)).toBe("M 0 100 L 0 0 L 100 0 L 100 100 Z");
    expect(stepLinePath([1], GEOMETRY)).toBe("M 0 0 L 100 0");
  });

  it("never emits NaN and returns empty strings for invalid geometry", () => {
    const empty: StepChartGeometry = { ...GEOMETRY, max: 0 };
    expect(stepAreaPath([0.5], empty)).toBe("");
    expect(stepLinePath([0.5], empty)).toBe("");
    expect(stepAreaPath([], GEOMETRY)).toBe("");
    expect(stepLinePath([], GEOMETRY)).toBe("");
    expect(stepAreaPath([0.5], { ...GEOMETRY, x1: 0 })).toBe("");
    expect(stepAreaPath([0.5], { ...GEOMETRY, max: -1 })).toBe("");

    const prior = logEdges()
      .slice(1)
      .map(() => 0.05);
    const path = stepAreaPath(prior, { ...GEOMETRY, max: distributionMax(prior) });
    expect(path).not.toContain("NaN");
    expect(path.endsWith("Z")).toBe(true);
  });

  it("draws the full 27-bin prior above the baseline", () => {
    const bins = 27;
    const prior = Array.from({ length: bins }, () => 0.03);
    const geometry = { ...GEOMETRY, max: 0.05 };
    const area = stepAreaPath(prior, geometry);
    const line = stepLinePath(prior, geometry);
    // y for a mass of 0.03 when max is 0.05: 100 - 0.6 * 100 = 40.
    expect(area.startsWith("M 0 100 L 0 40")).toBe(true);
    expect(area.endsWith("L 100 40 L 100 100 Z")).toBe(true);
    expect(line.startsWith("M 0 40")).toBe(true);
    expect(area).not.toContain("NaN");
    expect(line).not.toContain("NaN");
  });
});

describe("valueToX", () => {
  const edges = [100, 1000, 10_000];

  it("places values on a log scale between the outer bin edges", () => {
    expect(valueToX(100, edges, 0, 100)).toBeCloseTo(0, 10);
    expect(valueToX(10_000, edges, 0, 100)).toBeCloseTo(100, 10);
    expect(valueToX(1000, edges, 0, 100)).toBeCloseTo(50, 10);
    expect(valueToX(316.227766, edges, 10, 110)).toBeCloseTo(35, 4);
  });

  it("is monotonic and clamps values beyond the edges", () => {
    const x250 = valueToX(250, edges, 0, 100) as number;
    const x500 = valueToX(500, edges, 0, 100) as number;
    const x2000 = valueToX(2000, edges, 0, 100) as number;
    expect(x250).toBeLessThan(x500);
    expect(x500).toBeLessThan(x2000);
    expect(valueToX(10, edges, 0, 100)).toBe(0);
    expect(valueToX(90_000, edges, 0, 100)).toBe(100);
  });

  it("returns null for invalid values or edges", () => {
    expect(valueToX(0, edges, 0, 100)).toBeNull();
    expect(valueToX(-5, edges, 0, 100)).toBeNull();
    expect(valueToX(Number.NaN, edges, 0, 100)).toBeNull();
    expect(valueToX(500, [0, 1000], 0, 100)).toBeNull();
    expect(valueToX(500, [10_000, 100], 0, 100)).toBeNull();
    expect(valueToX(500, [100], 0, 100)).toBeNull();
    expect(valueToX(500, [], 0, 100)).toBeNull();
    expect(valueToX(500, edges, 100, 100)).toBeNull();
  });

  it("works with the real core bin edges for every chart tick", () => {
    const edges = logEdges();
    let previous = -1;
    for (const tick of [50, 200, 1000, 4000, 12_000]) {
      const x = valueToX(tick, edges, 8, 312);
      expect(x).not.toBeNull();
      expect(x as number).toBeGreaterThanOrEqual(8);
      expect(x as number).toBeLessThanOrEqual(312);
      expect(x as number).toBeGreaterThan(previous);
      previous = x as number;
    }
  });
});
