import { describe, expect, it } from "vitest";
import {
  CITY,
  FUSION_MAX_VIS_M,
  FUSION_MIN_VIS_M,
  REPORT_MAX_AGE_MIN,
  SIMULATION_SCENARIOS,
  buildGrid,
  createForecastSamples,
  createSimulatedReports,
  visibilityAt,
  type SimulationScenario,
  type SimulationScenarioId,
} from "../src/index.js";

const NOW = 1_800_000_000_000;

function scenario(id: SimulationScenarioId): SimulationScenario {
  const found = SIMULATION_SCENARIOS.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`Missing scenario ${id}`);
  return found;
}

describe("simulated fog scenarios", () => {
  it("produce finite, clamped visibility across every grid cell", () => {
    for (const candidate of SIMULATION_SCENARIOS) {
      for (const cell of buildGrid(CITY.bbox)) {
        const visibilityM = visibilityAt(candidate, cell.center);
        expect(Number.isFinite(visibilityM)).toBe(true);
        expect(visibilityM).toBeGreaterThanOrEqual(FUSION_MIN_VIS_M);
        expect(visibilityM).toBeLessThanOrEqual(FUSION_MAX_VIS_M);
      }
    }
  });

  it("puts the river fog bank over the river and much clearer air to the south", () => {
    const river = scenario("river_fog");
    const blob = river.blobs[1]!;
    const atBlob = visibilityAt(river, blob.center);
    const south = visibilityAt(river, { lat: CITY.bbox.south + 0.005, lon: blob.center.lon });

    expect(atBlob).toBeLessThan(100);
    expect(south).toBeGreaterThan(atBlob * 20);
    expect(south).toBeGreaterThan(3_000);
  });

  it("keeps the clear scenario above 4 km everywhere", () => {
    const clear = scenario("clear");
    for (const cell of buildGrid(CITY.bbox)) {
      expect(visibilityAt(clear, cell.center)).toBeGreaterThan(4_000);
    }
  });

  it("makes the dense-centre scenario denser at the centre than at the corners", () => {
    const dense = scenario("dense_centre");
    const centre = visibilityAt(dense, CITY.center);
    const southWest = visibilityAt(dense, {
      lat: CITY.bbox.south + 0.001,
      lon: CITY.bbox.west + 0.001,
    });
    expect(centre).toBeLessThan(100);
    expect(southWest).toBeGreaterThan(centre * 5);
  });
});

describe("createSimulatedReports", () => {
  it("is deterministic for a seed and returns valid SIM reports", () => {
    const river = scenario("river_fog");
    const reports = createSimulatedReports({ scenario: river, count: 50, nowMs: NOW, seed: 7 });
    const repeated = createSimulatedReports({
      scenario: river,
      count: 50,
      nowMs: NOW,
      seed: 7,
    });

    expect(repeated).toEqual(reports);
    expect(reports).toHaveLength(50);
    expect(new Set(reports.map((report) => report.id)).size).toBe(50);
    expect(reports.some((report) => report.mode === "generic")).toBe(true);
    expect(reports.some((report) => report.mode === "landmark")).toBe(true);

    for (const report of reports) {
      expect(report.source).toBe("SIM");
      expect(report.id.startsWith("sim-river_fog-7-")).toBe(true);
      expect(report.lat).toBeGreaterThanOrEqual(CITY.bbox.south);
      expect(report.lat).toBeLessThanOrEqual(CITY.bbox.north);
      expect(report.lon).toBeGreaterThanOrEqual(CITY.bbox.west);
      expect(report.lon).toBeLessThanOrEqual(CITY.bbox.east);
      expect(report.accuracyM).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(report.accuracyM)).toBe(true);
      expect(report.observedAtMs).toBeLessThanOrEqual(NOW);

      const ageMin = (NOW - report.observedAtMs) / 60_000;
      expect(ageMin).toBeGreaterThanOrEqual(0);
      expect(ageMin).toBeLessThan(150);

      expect(report.minM).toBeGreaterThanOrEqual(0);
      if (report.maxM !== null) expect(report.maxM).toBeGreaterThan(report.minM);
    }
  });

  it("changes reports when the seed changes", () => {
    const river = scenario("river_fog");
    const first = createSimulatedReports({ scenario: river, count: 5, nowMs: NOW, seed: 1 });
    const second = createSimulatedReports({ scenario: river, count: 5, nowMs: NOW, seed: 2 });
    expect(second.map((report) => report.lat)).not.toEqual(first.map((report) => report.lat));
  });

  it("rejects invalid counts and age windows", () => {
    const river = scenario("river_fog");
    expect(() =>
      createSimulatedReports({ scenario: river, count: -1, nowMs: NOW, seed: 1 }),
    ).toThrow(RangeError);
    expect(() =>
      createSimulatedReports({ scenario: river, count: 1.5, nowMs: NOW, seed: 1 }),
    ).toThrow(RangeError);
    expect(() =>
      createSimulatedReports({
        scenario: river,
        count: 1,
        nowMs: NOW,
        seed: 1,
        maxAgeMin: REPORT_MAX_AGE_MIN,
      }),
    ).toThrow(RangeError);
  });
});

describe("createForecastSamples", () => {
  it("returns a 3x3 grid of valid samples inside the Patna bbox", () => {
    const samples = createForecastSamples({ scenario: scenario("river_fog"), seed: 5 });
    expect(samples).toHaveLength(9);
    for (const sample of samples) {
      expect(sample.lat).toBeGreaterThanOrEqual(CITY.bbox.south);
      expect(sample.lat).toBeLessThanOrEqual(CITY.bbox.north);
      expect(sample.lon).toBeGreaterThanOrEqual(CITY.bbox.west);
      expect(sample.lon).toBeLessThanOrEqual(CITY.bbox.east);
      expect(sample.visibilityM).not.toBeNull();
      expect(sample.visibilityM!).toBeGreaterThanOrEqual(FUSION_MIN_VIS_M);
      expect(sample.visibilityM!).toBeLessThanOrEqual(FUSION_MAX_VIS_M);
    }
  });
});
