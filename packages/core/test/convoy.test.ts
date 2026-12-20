import { describe, expect, it } from "vitest";
import {
  applyRiskHysteresis,
  assessCollisionRisk,
  bearingDeg,
  buildCorridorMetric,
  CITY,
  computeFogFactor,
  computeRelativeState,
  computeTtc,
  createAlertDedupeState,
  createBrakeDetectorState,
  createSeededRng,
  detectBrakesInSeries,
  evaluateAlertDedupe,
  evaluateHazardRelevance,
  formatConvoyScenarioTable,
  haversineMeters,
  nextGaussian,
  normalizeAngleDeg,
  PATNA_SIM_CORRIDOR,
  projectToLocalMeters,
  RISK_ORDER,
  roundConvoyCoord,
  runConvoyScenarioTable,
  sampleCorridor,
  signedAngleDiffDeg,
  stoppingDistanceMeters,
  unprojectFromLocalMeters,
  updateBrakeDetector,
  type HazardRecord,
  type SpeedSample,
  type VehicleState,
} from "../src/index.js";

const BASE_TS = Date.parse("2026-12-19T03:00:00Z");

function makeVehicle(overrides: Partial<VehicleState> = {}): VehicleState {
  return {
    vehicleId: "veh-1",
    lat: CITY.center.lat,
    lon: CITY.center.lon,
    speedMs: 20,
    headingDeg: 90, // due east
    accuracyM: 5,
    tsMs: BASE_TS,
    source: "SIM",
    ...overrides,
  };
}

function makeVehicleAtOffset(
  origin: VehicleState,
  eastM: number,
  northM: number,
  overrides: Partial<VehicleState> = {},
): VehicleState {
  const pos = unprojectFromLocalMeters({ eastM, northM }, origin);
  return makeVehicle({
    vehicleId: "veh-2",
    lat: pos.lat,
    lon: pos.lon,
    headingDeg: origin.headingDeg,
    speedMs: origin.speedMs,
    ...overrides,
  });
}

describe("convoy projection and angle helpers", () => {
  it("matches haversine distance within 0.2% across 2 km at Patna latitude", () => {
    const origin = CITY.center;
    const offsets = [
      { eastM: 500, northM: 0 },
      { eastM: 0, northM: 1000 },
      { eastM: -1200, northM: 1500 },
      { eastM: 1400, northM: -1400 },
    ];
    for (const off of offsets) {
      const target = unprojectFromLocalMeters(off, origin);
      const local = projectToLocalMeters(target, origin);
      const localDist = Math.hypot(local.eastM, local.northM);
      const havDist = haversineMeters(origin, target);
      const relErr = Math.abs(localDist - havDist) / havDist;
      expect(relErr).toBeLessThan(0.002);
      expect(local.eastM).toBeCloseTo(off.eastM, 2);
      expect(local.northM).toBeCloseTo(off.northM, 2);
    }
  });

  it("normalises angles and computes signed diffs cleanly", () => {
    expect(normalizeAngleDeg(-10)).toBe(350);
    expect(normalizeAngleDeg(370)).toBe(10);
    expect(signedAngleDiffDeg(10, 350)).toBe(20);
    expect(signedAngleDiffDeg(350, 10)).toBe(-20);
    expect(signedAngleDiffDeg(180, 0)).toBe(180);
    expect(signedAngleDiffDeg(0, 180)).toBe(180);
  });

  it("computes compass bearings and rounds coordinates to 5 decimals", () => {
    const origin = CITY.center;
    const north = unprojectFromLocalMeters({ eastM: 0, northM: 200 }, origin);
    const east = unprojectFromLocalMeters({ eastM: 200, northM: 0 }, origin);
    const south = unprojectFromLocalMeters({ eastM: 0, northM: -200 }, origin);
    const west = unprojectFromLocalMeters({ eastM: -200, northM: 0 }, origin);

    expect(bearingDeg(origin, north)).toBeCloseTo(0, 1);
    expect(bearingDeg(origin, east)).toBeCloseTo(90, 1);
    expect(bearingDeg(origin, south)).toBeCloseTo(180, 1);
    expect(bearingDeg(origin, west)).toBeCloseTo(270, 1);

    const rounded = roundConvoyCoord({ lat: 25.5941234, lon: 85.1376567 });
    expect(rounded).toEqual({ lat: 25.59412, lon: 85.13766 });
  });
});

describe("convoy relative state and TTC", () => {
  it("computes exact same-lane lead vehicle TTC with known numbers", () => {
    const ego = makeVehicle({ speedMs: 22, headingDeg: 90 });
    const lead = makeVehicleAtOffset(ego, 85, 0, { speedMs: 12, headingDeg: 90 });
    const rel = computeRelativeState(ego, lead);

    expect(rel.relation).toBe("same_dir_ahead");
    expect(rel.alongTrackM).toBeCloseTo(85, 1);
    expect(rel.crossTrackM).toBeCloseTo(0, 1);
    expect(rel.closingSpeedMs).toBeCloseTo(10, 2);

    // gap = 85 - 5 = 80 m; TTC = 80 / 10 = 8.0 s
    const ttc = computeTtc(rel.alongTrackM, rel.closingSpeedMs);
    expect(ttc.gapM).toBeCloseTo(80, 1);
    expect(ttc.ttcS).toBeCloseTo(8.0, 2);
  });

  it("returns null TTC when not closing above 0.5 m/s", () => {
    expect(computeTtc(50, 0.5).ttcS).toBeNull();
    expect(computeTtc(50, -3).ttcS).toBeNull();
    expect(computeTtc(3, 5)).toEqual({ gapM: -2, ttcS: 0 });
  });

  it("does not alert oncoming vehicles", () => {
    const ego = makeVehicle({ speedMs: 20, headingDeg: 0 }); // north
    const oncoming = makeVehicleAtOffset(ego, 2, 100, { speedMs: 20, headingDeg: 175 });
    const rel = computeRelativeState(ego, oncoming);
    const risk = assessCollisionRisk(ego, rel, { visibilityP10M: 100 });

    expect(rel.relation).toBe("oncoming");
    expect(risk.level).toBe("none");
    expect(risk.ttcS).toBeNull();
  });

  it("does not alert vehicles behind ego", () => {
    const ego = makeVehicle({ speedMs: 15, headingDeg: 90 });
    const behind = makeVehicleAtOffset(ego, -40, 1, { speedMs: 25, headingDeg: 90 });
    const rel = computeRelativeState(ego, behind);
    const risk = assessCollisionRisk(ego, rel, { visibilityP10M: 80 });

    expect(rel.relation).toBe("same_dir_behind");
    expect(risk.level).toBe("none");
  });

  it("does not alert vehicles with cross-track offset beyond 20 m", () => {
    const ego = makeVehicle({ speedMs: 25, headingDeg: 90 });
    const parallel = makeVehicleAtOffset(ego, 50, -25, { speedMs: 5, headingDeg: 90 });
    const rel = computeRelativeState(ego, parallel);
    const risk = assessCollisionRisk(ego, rel, { visibilityP10M: 80 });

    expect(Math.abs(rel.crossTrackM)).toBeGreaterThan(20);
    expect(rel.relation).toBe("adjacent_or_cross");
    expect(risk.level).toBe("none");
  });
});

describe("stopping distance and fog-aware risk", () => {
  it("matches hand-computed stopping distance values (tReact=1.5s, a=4m/s^2)", () => {
    // v = 0 -> 0 m
    expect(stoppingDistanceMeters(0)).toBe(0);
    // v = 10 -> 15 + 100/8 = 27.5 m
    expect(stoppingDistanceMeters(10)).toBeCloseTo(27.5, 6);
    // v = 20 -> 30 + 400/8 = 80 m
    expect(stoppingDistanceMeters(20)).toBeCloseTo(80, 6);
    // v = 25 -> 37.5 + 625/8 = 115.625 m
    expect(stoppingDistanceMeters(25)).toBeCloseTo(115.625, 6);
  });

  it("computes fogFactor monotonically in [0, 1]", () => {
    expect(computeFogFactor(null)).toBe(0);
    expect(computeFogFactor(300)).toBe(0);
    expect(computeFogFactor(1000)).toBe(0);
    expect(computeFogFactor(150)).toBeCloseTo(0.5, 6);
    expect(computeFogFactor(60)).toBeCloseTo(0.8, 6);
  });

  it("lowers risk margins in thicker fog (equal or higher risk)", () => {
    const ego = makeVehicle({ speedMs: 22, headingDeg: 90 });
    // gap = 80 m, closing = 10 m/s -> TTC = 8.0 s
    const lead = makeVehicleAtOffset(ego, 85, 0, { speedMs: 12, headingDeg: 90 });
    const rel = computeRelativeState(ego, lead);

    const clear = assessCollisionRisk(ego, rel, { visibilityP10M: 1500 });
    const moderateFog = assessCollisionRisk(ego, rel, { visibilityP10M: 150 });
    const denseFog = assessCollisionRisk(ego, rel, { visibilityP10M: 60 });

    // Clear: TTC 8.0 s -> caution (< 10 s)
    expect(clear.level).toBe("caution");
    // Moderate fog (150 m): fogFactor 0.5 -> warning threshold 9.0 s -> warning
    expect(moderateFog.level).toBe("warning");
    // Dense fog (60 m): fogFactor 0.8 -> warning threshold 10.8 s, critical 5.4 s -> warning
    expect(RISK_ORDER[denseFog.level]).toBeGreaterThanOrEqual(RISK_ORDER[moderateFog.level]);
    expect(RISK_ORDER[moderateFog.level]).toBeGreaterThanOrEqual(RISK_ORDER[clear.level]);
  });

  it("applies no fog adjustment when fog visibility is unknown", () => {
    const ego = makeVehicle({ speedMs: 22, headingDeg: 90 });
    const lead = makeVehicleAtOffset(ego, 85, 0, { speedMs: 12, headingDeg: 90 });
    const rel = computeRelativeState(ego, lead);

    const unknown = assessCollisionRisk(ego, rel, null);
    expect(unknown.fogAdjusted).toBe(false);
    expect(unknown.fogFactor).toBe(0);
    expect(unknown.speedTooHighForVisibility).toBe(false);
    expect(unknown.level).toBe("caution");
    expect(unknown.reasons.some((r) => r.toLowerCase().includes("unknown"))).toBe(true);
  });

  it("raises caution when stopping distance exceeds 80% of visibility with lead within 2x visibility", () => {
    const ego = makeVehicle({ speedMs: 20, headingDeg: 90 }); // stopping distance 80 m
    const lead = makeVehicleAtOffset(ego, 120, 0, { speedMs: 20, headingDeg: 90 }); // not closing
    const rel = computeRelativeState(ego, lead);

    // visP10 = 80 m -> 0.8*80 = 64 m < 80 m stopping dist; distance 120 <= 2*80 (160)
    const risk = assessCollisionRisk(ego, rel, { visibilityP10M: 80 });
    expect(risk.speedTooHighForVisibility).toBe(true);
    expect(risk.level).toBe("caution");
  });

  it("triggers critical when gap is less than closing stopping distance", () => {
    const ego = makeVehicle({ speedMs: 25, headingDeg: 90 });
    // closing = 20 m/s -> stoppingDistance(20) = 80 m; gap = 50 m (< 80 m), TTC = 2.5 s
    const lead = makeVehicleAtOffset(ego, 55, 0, { speedMs: 5, headingDeg: 90 });
    const rel = computeRelativeState(ego, lead);
    const risk = assessCollisionRisk(ego, rel, { visibilityP10M: 1500 });
    expect(risk.level).toBe("critical");
  });
});

describe("sudden braking detection", () => {
  it("detects hard braking on a synthetic 1 Hz speed series", () => {
    const series: SpeedSample[] = [25, 25, 25, 21, 17, 13, 9, 5].map((speedMs, i) => ({
      tsMs: BASE_TS + i * 1000,
      speedMs,
      accuracyM: 6,
    }));
    const events = detectBrakesInSeries("lead-1", series);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0]?.vehicleId).toBe("lead-1");
    expect(events[0]?.trigger).toBe("decel");
    expect(events[0]?.decelMps2).toBeGreaterThanOrEqual(3.0);
  });

  it("detects a >= 30% speed drop within 3 s even with moderate decel", () => {
    // 2.5 m/s^2 decel (< 3.0 m/s^2 consecutive threshold), smoothed drops 25 -> 17.5 (30%) in 3 s.
    const series: SpeedSample[] = [25, 25, 25, 22.5, 20, 17.5, 16].map((speedMs, i) => ({
      tsMs: BASE_TS + i * 1000,
      speedMs,
      accuracyM: 8,
    }));
    const events = detectBrakesInSeries("lead-drop", series);
    expect(events.length).toBe(1);
    expect(events[0]?.trigger).toBe("speed_drop");
    expect(events[0]?.dropFraction).toBeGreaterThanOrEqual(0.3);
  });

  it("ignores single-sample GPS speed noise without false triggers", () => {
    const noisy: SpeedSample[] = [25, 25, 25, 10, 25, 25, 24, 26, 12, 25, 25].map((speedMs, i) => ({
      tsMs: BASE_TS + i * 1000,
      speedMs,
      accuracyM: 10,
    }));
    const events = detectBrakesInSeries("noisy-1", noisy);
    expect(events).toEqual([]);
  });

  it("ignores poor GPS accuracy (> 50 m) and low speeds (< 5 m/s)", () => {
    const poorAccuracy: SpeedSample[] = [25, 25, 25, 15, 10, 6].map((speedMs, i) => ({
      tsMs: BASE_TS + i * 1000,
      speedMs,
      accuracyM: 80,
    }));
    expect(detectBrakesInSeries("bad-gps", poorAccuracy)).toEqual([]);

    const slow: SpeedSample[] = [4.5, 4.0, 3.0, 1.5, 0.5].map((speedMs, i) => ({
      tsMs: BASE_TS + i * 1000,
      speedMs,
      accuracyM: 5,
    }));
    expect(detectBrakesInSeries("slow-veh", slow)).toEqual([]);
  });

  it("debounces repeated brake events within 10 s per vehicle", () => {
    let state = createBrakeDetectorState();
    const samples: SpeedSample[] = [25, 25, 25, 20, 15, 10, 15, 20, 20, 20, 14, 9, 5].map(
      (speedMs, i) => ({
        tsMs: BASE_TS + i * 1000,
        speedMs,
        accuracyM: 5,
      }),
    );
    const emitted: number[] = [];
    for (const s of samples) {
      const res = updateBrakeDetector(state, "debounced", s);
      state = res.state;
      if (res.event) emitted.push(res.event.tsMs - BASE_TS);
    }
    expect(emitted.length).toBe(1);
  });
});

describe("hazard approach relevance", () => {
  it("flags a hazard ahead within 2 km and ±30° with ETA", () => {
    const ego = makeVehicle({ speedMs: 20, headingDeg: 90 });
    const pos = unprojectFromLocalMeters({ eastM: 600, northM: 50 }, ego);
    const hazard: HazardRecord = {
      id: "hz-1",
      type: "stopped_vehicle",
      lat: pos.lat,
      lon: pos.lon,
      source: "LIVE",
      tsMs: BASE_TS,
      expiresAt: Math.floor(BASE_TS / 1000) + 1800,
    };
    const rel = evaluateHazardRelevance(ego, hazard);
    expect(rel.relevant).toBe(true);
    expect(rel.etaS).not.toBeNull();
    expect(rel.etaS ?? 0).toBeCloseTo(rel.distanceM / 20, 2);
  });

  it("ignores hazards behind, beyond 2 km, or when ego speed <= 3 m/s", () => {
    const ego = makeVehicle({ speedMs: 20, headingDeg: 90 });
    const behindPos = unprojectFromLocalMeters({ eastM: -300, northM: 0 }, ego);
    const farPos = unprojectFromLocalMeters({ eastM: 2500, northM: 0 }, ego);
    const aheadPos = unprojectFromLocalMeters({ eastM: 400, northM: 0 }, ego);

    const mkHz = (id: string, pos: { lat: number; lon: number }): HazardRecord => ({
      id,
      type: "accident",
      lat: pos.lat,
      lon: pos.lon,
      source: "SIM",
      tsMs: BASE_TS,
      expiresAt: Math.floor(BASE_TS / 1000) + 1800,
    });

    expect(evaluateHazardRelevance(ego, mkHz("behind", behindPos)).relevant).toBe(false);
    expect(evaluateHazardRelevance(ego, mkHz("far", farPos)).relevant).toBe(false);
    expect(
      evaluateHazardRelevance(makeVehicle({ speedMs: 2, headingDeg: 90 }), mkHz("slow", aheadPos))
        .relevant,
    ).toBe(false);
  });
});

describe("alert de-duplication and hysteresis", () => {
  it("suppresses duplicate alerts for 20 s unless risk escalates", () => {
    let state = createAlertDedupeState();

    const first = evaluateAlertDedupe(state, "veh-2", "caution", BASE_TS);
    expect(first.shouldSend).toBe(true);
    state = first.nextState;

    const repeat = evaluateAlertDedupe(state, "veh-2", "caution", BASE_TS + 10_000);
    expect(repeat.shouldSend).toBe(false);
    expect(repeat.reason).toBe("deduped");
    state = repeat.nextState;

    const escalated = evaluateAlertDedupe(state, "veh-2", "critical", BASE_TS + 12_000);
    expect(escalated.shouldSend).toBe(true);
    expect(escalated.reason).toBe("escalated");
    state = escalated.nextState;

    const afterWindow = evaluateAlertDedupe(state, "veh-2", "critical", BASE_TS + 33_000);
    expect(afterWindow.shouldSend).toBe(true);
  });

  it("holds elevated risk until TTC clears release margin", () => {
    // Clear critical threshold = 3.0 s; release = 3.75 s
    expect(applyRiskHysteresis("critical", "warning", 3.4, 0)).toBe("critical");
    expect(applyRiskHysteresis("critical", "warning", 4.0, 0)).toBe("warning");
    expect(applyRiskHysteresis("critical", "none", null, 0)).toBe("none");
    // Escalation is always immediate
    expect(applyRiskHysteresis("caution", "critical", 2.0, 0)).toBe("critical");
  });
});

describe("convoy scenario table helper", () => {
  it("formats a deterministic scenario table covering cruise, closing, brake and fog", () => {
    const rows = runConvoyScenarioTable();
    expect(rows.length).toBe(6);
    const md = formatConvoyScenarioTable(rows);
    expect(md).toContain("SIMULATED");
    expect(md).toContain("Cruise (clear)");
    expect(md).toContain("Hard brake ahead (clear)");
    expect(md).toContain("Closing (thick fog 100 m)");
  });
});

describe("convoy corridor polyline helpers", () => {
  it("samples positions and headings in both directions along the Patna sim corridor", () => {
    const corridor = buildCorridorMetric(PATNA_SIM_CORRIDOR);
    expect(corridor.totalLengthM).toBeGreaterThan(4500);
    const fwd = sampleCorridor(corridor, 1000, 1);
    const rev = sampleCorridor(corridor, 1000, -1);
    expect(fwd.lat).toBeCloseTo(rev.lat, 6);
    expect(fwd.lon).toBeCloseTo(rev.lon, 6);
    expect(Math.abs(signedAngleDiffDeg(rev.headingDeg, fwd.headingDeg))).toBeCloseTo(180, 1);
  });

  it("produces deterministic Gaussian samples for a fixed seed", () => {
    const r1 = createSeededRng(42);
    const r2 = createSeededRng(42);
    expect(nextGaussian(r1)).toBeCloseTo(nextGaussian(r2), 10);
  });
});
