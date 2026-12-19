/**
 * Deterministic Phase A scenario builder for the printed Convoy Guard risk table.
 * SIMULATED data only — no real vehicles or weather observations.
 */

import { CITY } from "../config.js";
import type { FogContext, RiskAssessment, VehicleState } from "./convoy-types.js";
import { unprojectFromLocalMeters } from "./projection.js";
import { computeRelativeState } from "./relative.js";
import { assessCollisionRisk } from "./risk.js";

export interface ConvoyScenarioRow {
  label: string;
  gapM: number;
  egoSpeedMs: number;
  leadSpeedMs: number;
  visibilityP10M: number | null;
  assessment: RiskAssessment;
}

const FIXED_NOW_MS = Date.parse("2026-12-19T03:00:00Z");

export function runConvoyScenarioTable(): ConvoyScenarioRow[] {
  const origin = CITY.center;
  const cases: Array<{
    label: string;
    alongM: number;
    egoSpeedMs: number;
    leadSpeedMs: number;
    visibilityP10M: number | null;
  }> = [
    { label: "Cruise (clear)", alongM: 120, egoSpeedMs: 20, leadSpeedMs: 20, visibilityP10M: 1500 },
    { label: "Closing (clear)", alongM: 80, egoSpeedMs: 22, leadSpeedMs: 12, visibilityP10M: 1500 },
    {
      label: "Hard brake ahead (clear)",
      alongM: 35,
      egoSpeedMs: 20,
      leadSpeedMs: 5,
      visibilityP10M: 1500,
    },
    {
      label: "Closing (thick fog 100 m)",
      alongM: 80,
      egoSpeedMs: 22,
      leadSpeedMs: 12,
      visibilityP10M: 100,
    },
    {
      label: "Cruise (thick fog 80 m)",
      alongM: 100,
      egoSpeedMs: 20,
      leadSpeedMs: 20,
      visibilityP10M: 80,
    },
    {
      label: "Closing (no fog data)",
      alongM: 80,
      egoSpeedMs: 22,
      leadSpeedMs: 12,
      visibilityP10M: null,
    },
  ];

  return cases.map((c) => {
    const ego: VehicleState = {
      vehicleId: "ego-sim",
      lat: origin.lat,
      lon: origin.lon,
      speedMs: c.egoSpeedMs,
      headingDeg: 90, // Heading due east
      accuracyM: 5,
      tsMs: FIXED_NOW_MS,
      source: "SIM",
    };
    const leadPos = unprojectFromLocalMeters({ eastM: c.alongM, northM: 0 }, origin);
    const lead: VehicleState = {
      vehicleId: "lead-sim",
      lat: leadPos.lat,
      lon: leadPos.lon,
      speedMs: c.leadSpeedMs,
      headingDeg: 90,
      accuracyM: 5,
      tsMs: FIXED_NOW_MS,
      source: "SIM",
    };
    const fog: FogContext | null =
      c.visibilityP10M === null ? null : { visibilityP10M: c.visibilityP10M };
    const relative = computeRelativeState(ego, lead);
    const assessment = assessCollisionRisk(ego, relative, fog);
    return {
      label: c.label,
      gapM: assessment.gapM ?? c.alongM - 5,
      egoSpeedMs: c.egoSpeedMs,
      leadSpeedMs: c.leadSpeedMs,
      visibilityP10M: c.visibilityP10M,
      assessment,
    };
  });
}

export function formatConvoyScenarioTable(rows: readonly ConvoyScenarioRow[]): string {
  const lines = [
    "Convoy Guard risk scenario table (SIMULATED)",
    "",
    "| Scenario | Gap (m) | Ego / Lead (m/s) | Vis p10 (m) | Closing (m/s) | TTC (s) | Fog factor | Level | Speed > vis |",
    "|---|---:|---:|---:|---:|---:|---:|---|---|",
  ];
  for (const r of rows) {
    const ttc = r.assessment.ttcS === null ? "—" : r.assessment.ttcS.toFixed(1);
    const vis = r.visibilityP10M === null ? "unknown" : String(r.visibilityP10M);
    lines.push(
      `| ${r.label} | ${r.gapM.toFixed(0)} | ${r.egoSpeedMs} / ${r.leadSpeedMs} | ${vis} | ${r.assessment.closingSpeedMs.toFixed(1)} | ${ttc} | ${r.assessment.fogFactor.toFixed(2)} | ${r.assessment.level} | ${r.assessment.speedTooHighForVisibility ? "yes" : "no"} |`,
    );
  }
  return lines.join("\n");
}
