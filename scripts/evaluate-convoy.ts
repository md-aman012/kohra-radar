/**
 * Offline synthetic evaluation for Convoy Guard (no AWS, no network).
 *
 * Replays cruise and hard-brake scenarios across 20 deterministic seeds with
 * GPS-like position and speed noise directly against @kohra/core functions.
 * Results are SIMULATED and are NOT real-world validation.
 *
 * Usage: npm run eval-convoy
 */

import {
  assessCollisionRisk,
  buildCorridorMetric,
  clamp,
  computeRelativeState,
  createBrakeDetectorState,
  createSeededRng,
  nextGaussian,
  PATNA_SIM_CORRIDOR,
  RISK_ORDER,
  sampleCorridor,
  unprojectFromLocalMeters,
  updateBrakeDetector,
  type FogContext,
  type VehicleState,
} from "@kohra/core";

const SEEDS = 20;
const GPS_SIGMA_M = 3.5;
const SPEED_SIGMA_MS = 0.35;
const BASE_TS = Date.parse("2026-12-19T03:00:00Z");

interface EvalConfig {
  label: string;
  scenario: "cruise" | "brake";
  fogP10M: number | null;
}

interface EvalRow {
  label: string;
  runs: number;
  falseAlertRatePct: number;
  falseBrakeEvents: number;
  missedBrakeAlerts: number;
  meanRiskLeadS: number | null;
  meanBrakeLeadS: number | null;
}

const CORRIDOR = buildCorridorMetric(PATNA_SIM_CORRIDOR);

function noisyVehicle(
  id: string,
  distM: number,
  speedMs: number,
  tsMs: number,
  rng: () => number,
): VehicleState {
  const sample = sampleCorridor(CORRIDOR, distM, 1);
  const pos = unprojectFromLocalMeters(
    { eastM: nextGaussian(rng) * GPS_SIGMA_M, northM: nextGaussian(rng) * GPS_SIGMA_M },
    sample,
  );
  return {
    vehicleId: id,
    lat: pos.lat,
    lon: pos.lon,
    speedMs: clamp(speedMs + nextGaussian(rng) * SPEED_SIGMA_MS, 0, 70),
    headingDeg: sample.headingDeg,
    accuracyM: clamp(Math.abs(nextGaussian(rng)) * 4 + 4, 2, 25),
    tsMs,
    source: "SIM",
  };
}

function evaluateConfig(cfg: EvalConfig): EvalRow {
  const fog: FogContext | null = cfg.fogP10M === null ? null : { visibilityP10M: cfg.fogP10M };

  let totalTicks = 0;
  let falseRiskTicks = 0;
  let falseBrakeEvents = 0;
  let missedBrakeAlerts = 0;
  const riskLeadTimes: number[] = [];
  const brakeLeadTimes: number[] = [];

  for (let seed = 1; seed <= SEEDS; seed++) {
    const rng = createSeededRng(1000 + seed);
    let egoDist = 1200;
    let leadDist = cfg.scenario === "brake" ? 1320 : 1360;
    const egoSpeed = cfg.scenario === "brake" ? 25 : 20;
    let leadSpeed = egoSpeed;
    let brakeState = createBrakeDetectorState();

    let firstHighRiskTick: number | null = null;
    let firstBrakeTick: number | null = null;
    let contactTick: number | null = null;

    const maxTicks = cfg.scenario === "cruise" ? 60 : 25;

    for (let t = 0; t < maxTicks; t++) {
      if (cfg.scenario === "brake" && t >= 5 && t < 9) {
        leadSpeed = Math.max(0, leadSpeed - 6.25);
      } else if (cfg.scenario === "brake" && t >= 9) {
        leadSpeed = 0;
      }

      egoDist += egoSpeed;
      leadDist += leadSpeed;
      const gapTrue = leadDist - egoDist - 5;

      const tsMs = BASE_TS + t * 1000;
      const ego = noisyVehicle("ego", egoDist, egoSpeed, tsMs, rng);
      const lead = noisyVehicle("lead", leadDist, leadSpeed, tsMs, rng);

      const rel = computeRelativeState(ego, lead);
      const risk = assessCollisionRisk(ego, rel, fog);

      const brakeUpdate = updateBrakeDetector(brakeState, "lead", {
        tsMs,
        speedMs: lead.speedMs,
        accuracyM: lead.accuracyM,
      });
      brakeState = brakeUpdate.state;

      if (cfg.scenario === "cruise") {
        totalTicks++;
        if (RISK_ORDER[risk.level] >= RISK_ORDER.warning) {
          falseRiskTicks++;
        }
        if (brakeUpdate.event !== null) {
          falseBrakeEvents++;
        }
      } else {
        if (firstHighRiskTick === null && RISK_ORDER[risk.level] >= RISK_ORDER.warning) {
          firstHighRiskTick = t;
        }
        if (firstBrakeTick === null && brakeUpdate.event !== null) {
          firstBrakeTick = t;
        }
        if (contactTick === null && gapTrue <= 0) {
          contactTick = t;
          break;
        }
      }
    }

    if (cfg.scenario === "brake" && contactTick !== null) {
      if (firstHighRiskTick === null || firstHighRiskTick >= contactTick) {
        missedBrakeAlerts++;
      } else {
        riskLeadTimes.push(contactTick - firstHighRiskTick);
      }
      if (firstBrakeTick !== null && firstBrakeTick < contactTick) {
        brakeLeadTimes.push(contactTick - firstBrakeTick);
      }
    }
  }

  const avg = (arr: number[]) =>
    arr.length === 0 ? null : arr.reduce((a, b) => a + b, 0) / arr.length;

  return {
    label: cfg.label,
    runs: SEEDS,
    falseAlertRatePct: totalTicks === 0 ? 0 : (falseRiskTicks / totalTicks) * 100,
    falseBrakeEvents,
    missedBrakeAlerts,
    meanRiskLeadS: avg(riskLeadTimes),
    meanBrakeLeadS: avg(brakeLeadTimes),
  };
}

function main(): void {
  const configs: EvalConfig[] = [
    { label: "Cruise (no fog data)", scenario: "cruise", fogP10M: null },
    { label: "Cruise (clear 1500 m)", scenario: "cruise", fogP10M: 1500 },
    { label: "Cruise (thick fog 80 m)", scenario: "cruise", fogP10M: 80 },
    { label: "Hard brake (no fog data)", scenario: "brake", fogP10M: null },
    { label: "Hard brake (clear 1500 m)", scenario: "brake", fogP10M: 1500 },
    { label: "Hard brake (fog 150 m)", scenario: "brake", fogP10M: 150 },
    { label: "Hard brake (thick fog 80 m)", scenario: "brake", fogP10M: 80 },
  ];

  const rows = configs.map(evaluateConfig);

  console.log("Kohra Radar Convoy Guard evaluation (SIMULATED)\n");
  console.log("Synthetic 1 Hz corridor replay (20 seeds, GPS sigma 3.5 m, speed sigma 0.35 m/s).");
  console.log("No real vehicles, real fog observations or AWS resources are involved.\n");
  console.log(
    "| Scenario | Runs | False warning/critical rate | False brake events | Missed alerts | Mean risk lead (s) | Mean brake lead (s) |",
  );
  console.log("|---|---:|---:|---:|---:|---:|---:|");
  for (const r of rows) {
    const riskLead = r.meanRiskLeadS === null ? "—" : r.meanRiskLeadS.toFixed(2);
    const brakeLead = r.meanBrakeLeadS === null ? "—" : r.meanBrakeLeadS.toFixed(2);
    const falseRate = r.label.startsWith("Cruise") ? `${r.falseAlertRatePct.toFixed(1)}%` : "—";
    const falseBrk = r.label.startsWith("Cruise") ? String(r.falseBrakeEvents) : "—";
    const missed = r.label.startsWith("Hard brake") ? String(r.missedBrakeAlerts) : "—";
    console.log(
      `| ${r.label} | ${r.runs} | ${falseRate} | ${falseBrk} | ${missed} | ${riskLead} | ${brakeLead} |`,
    );
  }
}

main();
