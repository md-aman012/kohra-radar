/** Shared CLI parsing and summary formatting for the simulation scripts. */

import {
  MS_PER_MINUTE,
  SIMULATION_SCENARIOS,
  visibilityAt,
  type FusionReport,
  type SimulationScenario,
} from "@kohra/core";

export function parseScenario(raw: string): SimulationScenario {
  const scenario = SIMULATION_SCENARIOS.find((candidate) => candidate.id === raw);
  if (scenario === undefined) {
    const valid = SIMULATION_SCENARIOS.map((candidate) => candidate.id).join(", ");
    throw new Error(`Unknown scenario "${raw}". Choose one of: ${valid}`);
  }
  return scenario;
}

export function parseIntegerOption(
  raw: string,
  name: string,
  min: number,
  max: number = Number.MAX_SAFE_INTEGER,
): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`--${name} must be an integer in [${min}, ${max}]`);
  }
  return value;
}

export function parseNumberOption(raw: string, name: string, min: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min) {
    throw new Error(`--${name} must be a number >= ${min}`);
  }
  return value;
}

export function parseNowMs(raw: string | undefined, fallbackMs: number): number {
  if (raw === undefined) return fallbackMs;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error(`--now must be an ISO date/time, got "${raw}"`);
  }
  return parsed;
}

export function formatMetres(value: number | null): string {
  if (value === null) return "unbounded";
  return value >= 1_000 ? `${(value / 1_000).toFixed(2)} km` : `${Math.round(value)} m`;
}

export function formatInterval(report: FusionReport): string {
  return `[${formatMetres(report.minM)}, ${formatMetres(report.maxM)})`;
}

export function timespan(values: readonly number[], digits: number = 0): string {
  if (values.length === 0) return "n/a";
  const min = Math.min(...values).toFixed(digits);
  const max = Math.max(...values).toFixed(digits);
  return min === max ? min : `${min}-${max}`;
}

/** Human-readable, no-PII summary of a generated SIM batch. */
export function describeReports(
  scenario: SimulationScenario,
  reports: readonly FusionReport[],
  nowMs: number,
): string[] {
  const generic = reports.filter((report) => report.mode === "generic").length;
  const landmark = reports.length - generic;
  const agesMin = reports.map((report) => (nowMs - report.observedAtMs) / MS_PER_MINUTE);
  const truthM = reports.map((report) => visibilityAt(scenario, report));
  const truthRange =
    truthM.length === 0
      ? "n/a"
      : `${formatMetres(Math.min(...truthM))} to ${formatMetres(Math.max(...truthM))}`;
  const lines = [
    `Scenario: ${scenario.label} (${scenario.id}) - ${scenario.description}`,
    `Reports: ${reports.length} simulated (source=SIM, pk=REPORT#SIM); ${generic} generic / ${landmark} landmark`,
    `Clock: ${new Date(nowMs).toISOString()}`,
    `Report ages: ${timespan(agesMin, 1)} min`,
    `Truth visibility at report points: ${truthRange}`,
  ];
  const samples = reports.slice(0, 3);
  if (samples.length > 0) {
    lines.push("Samples:");
    for (const report of samples) {
      const ageMin = ((nowMs - report.observedAtMs) / MS_PER_MINUTE).toFixed(1);
      lines.push(
        `  ${report.id} mode=${report.mode} age=${ageMin}m lat=${report.lat.toFixed(4)} lon=${report.lon.toFixed(4)} accuracy=${Math.round(report.accuracyM)}m interval=${formatInterval(report)}`,
      );
    }
  }
  return lines;
}
