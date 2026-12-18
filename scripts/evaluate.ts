/**
 * Print the offline synthetic evaluation table for the fusion engine.
 *
 * Everything here is SIMULATED: no AWS, no network, no real weather or user reports.
 * Usage: npm run eval [-- --seed=42 --counts=0,40,120]
 */

import { parseArgs } from "node:util";
import { runEvaluation, type EvaluationRow } from "@kohra/core";

/** Fixed clock keeps the evaluation reproducible. */
const EVAL_NOW_MS = Date.parse("2026-12-18T03:00:00Z");

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function parseCounts(raw: string): number[] {
  const parts = raw.split(",").map((part) => part.trim());
  const counts = parts.map((part) => Number(part));
  if (
    parts.some((part) => part.length === 0) ||
    counts.length === 0 ||
    counts.some((count) => !Number.isInteger(count) || count < 0)
  ) {
    throw new Error("--counts must be a comma-separated list of non-negative integers");
  }
  return counts;
}

function formatTable(rows: readonly EvaluationRow[]): string {
  const lines = [
    "Kohra Radar fusion evaluation (SIMULATED)",
    "",
    "Synthetic truth field + coarse 3x3 forecast with lognormal error + synthetic reports.",
    "No real weather observations, user reports or AWS resources are involved.",
    "",
    "| Scenario | Reports | Prior log10 MAE | Fused log10 MAE | Fused median err | Prior 80% cover | Fused 80% cover | Fused category acc. | Fused confidence |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const row of rows) {
    lines.push(
      `| ${row.scenarioLabel} | ${row.reportCount} | ${row.prior.log10Mae.toFixed(3)} | ${row.fused.log10Mae.toFixed(3)} | ${formatPercent(row.fused.medianRelativeError)} | ${formatPercent(row.prior.coverage80)} | ${formatPercent(row.fused.coverage80)} | ${formatPercent(row.fused.categoryAccuracy)} | ${row.fused.meanConfidence.toFixed(2)} |`,
    );
  }
  return lines.join("\n");
}

function main(): void {
  const { values } = parseArgs({
    options: {
      seed: { type: "string", default: "42" },
      counts: { type: "string", default: "0,40,120" },
    },
    strict: true,
    allowPositionals: false,
  });
  const seed = Number(values.seed);
  if (!Number.isFinite(seed)) throw new Error("--seed must be a number");

  const rows = runEvaluation({
    nowMs: EVAL_NOW_MS,
    seed,
    reportCounts: parseCounts(values.counts),
  });
  console.log(formatTable(rows));
}

main();
