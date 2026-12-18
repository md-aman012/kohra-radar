/**
 * Keep adding fresh SIMULATED reports to the SIM partition so the Simulated view
 * updates over time during a demo. Never writes LIVE data.
 *
 * Without --write this only prints one preview batch. With --write it loops until
 * --duration-minutes elapses (0 = until Ctrl+C) and requires a DynamoDB table.
 *
 * Usage: npm run simulate-live -- --write --scenario=river_fog --batch-size=3 --interval-seconds=15
 */

import { parseArgs } from "node:util";
import {
  createSimulatedReports,
  visibilityAt,
  type FusionReport,
  type SimulationScenario,
} from "@kohra/core";
import { DynamoFogRepository } from "../services/api/src/lib/repository.js";
import {
  describeReports,
  formatMetres,
  parseIntegerOption,
  parseNowMs,
  parseScenario,
  timespan,
} from "./lib/sim-cli.js";
import { writeSimulatedReports } from "../services/api/src/lib/sim-store.js";

/** New batches contain only recent reports so the map visibly changes. */
const LIVE_SIM_MAX_AGE_MIN = 10;

const USAGE = `Add fresh SIMULATED reports over time (never writes LIVE data).

Usage:
  npm run simulate-live -- [options]

Options:
  --scenario=river_fog      clear | river_fog | dense_centre | patchy (default: river_fog)
  --batch-size=3            Reports added per batch (default: 3)
  --interval-seconds=15     Seconds between batches (default: 15)
  --duration-minutes=10     Stop after this many minutes; 0 = until Ctrl+C (default: 10)
  --seed=1000               Base PRNG seed (default: 1000)
  --now=<ISO date>          Fixed clock for a one-batch preview (dry-run only)
  --table=<name>            DynamoDB table name (or TABLE_NAME environment variable)
  --region=ap-south-1       AWS region (default: ap-south-1)
  --write                   Actually write to DynamoDB (without it: one preview batch)
  --help                    Show this help

Safety: writes only pk=REPORT#SIM with source="SIM"; never touches REPORT#LIVE.`;

const TABLE_NAME_PATTERN = /^[A-Za-z0-9_.-]{3,255}$/;

let stopping = false;
let interruptSleep: (() => void) | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      interruptSleep = null;
      resolve();
    }, ms);
    interruptSleep = () => {
      clearTimeout(timer);
      interruptSleep = null;
      resolve();
    };
  });
}

process.on("SIGINT", () => {
  if (stopping) {
    console.error("\nSecond SIGINT: exiting immediately.");
    process.exit(130);
  }
  stopping = true;
  console.log("\nSIGINT received; stopping after the current batch...");
  interruptSleep?.();
});

function summarizeBatch(
  scenario: SimulationScenario,
  batchNumber: number,
  reports: readonly FusionReport[],
  nowMs: number,
): string {
  const truths = reports.map((report) => visibilityAt(scenario, report));
  const ages = reports.map((report) => (nowMs - report.observedAtMs) / 60_000);
  return `[${new Date(nowMs).toISOString()}] batch ${batchNumber}: ${reports.length} SIM report(s) for ${scenario.label}; truth ${formatMetres(Math.min(...truths))}-${formatMetres(Math.max(...truths))}; ages ${timespan(ages, 1)} min`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      scenario: { type: "string", default: "river_fog" },
      "batch-size": { type: "string", default: "3" },
      "interval-seconds": { type: "string", default: "15" },
      "duration-minutes": { type: "string", default: "10" },
      seed: { type: "string", default: "1000" },
      now: { type: "string" },
      table: { type: "string" },
      region: { type: "string", default: "ap-south-1" },
      write: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help === true) {
    console.log(USAGE);
    return;
  }

  const scenario = parseScenario(values.scenario ?? "river_fog");
  const batchSize = parseIntegerOption(values["batch-size"] ?? "3", "batch-size", 1, 100);
  const intervalSeconds = parseIntegerOption(
    values["interval-seconds"] ?? "15",
    "interval-seconds",
    1,
    3_600,
  );
  const durationMinutes = parseIntegerOption(
    values["duration-minutes"] ?? "10",
    "duration-minutes",
    0,
    1_440,
  );
  const seed = parseIntegerOption(values.seed ?? "1000", "seed", 0, 2_147_483_647);
  const region = values.region ?? "ap-south-1";

  console.log("Kohra Radar simulate-live (SIMULATED demo data; SIM partition only)");

  if (values.write !== true) {
    const nowMs = parseNowMs(values.now, Date.now());
    const reports = createSimulatedReports({
      scenario,
      count: batchSize,
      nowMs,
      seed: seed + 1,
      maxAgeMin: LIVE_SIM_MAX_AGE_MIN,
    });
    console.log(describeReports(scenario, reports, nowMs).join("\n"));
    console.log(
      "\nPreview only: nothing was written. Pass --write with --table=<name> (or TABLE_NAME) to add batches over time.",
    );
    return;
  }

  const tableName = values.table ?? process.env.TABLE_NAME;
  if (tableName === undefined || !TABLE_NAME_PATTERN.test(tableName)) {
    throw new Error(
      "A valid DynamoDB table name is required for --write: pass --table=<name> or set TABLE_NAME",
    );
  }

  process.env.AWS_REGION = region;
  const repo = new DynamoFogRepository(tableName);
  console.log(
    `Target: ${tableName} in ${region}; scenario=${scenario.id}; ${batchSize} report(s) every ${intervalSeconds}s; duration=${
      durationMinutes === 0 ? "until Ctrl+C" : `${durationMinutes} min`
    }.`,
  );

  const startedAt = Date.now();
  let batchNumber = 1;

  while (!stopping) {
    const nowMs = Date.now();
    const reports = createSimulatedReports({
      scenario,
      count: batchSize,
      nowMs,
      seed: seed + batchNumber,
      maxAgeMin: LIVE_SIM_MAX_AGE_MIN,
    });

    if (batchNumber === 1) {
      console.log(describeReports(scenario, reports, nowMs).join("\n"));
    }

    const written = await writeSimulatedReports(repo, reports, nowMs);
    console.log(summarizeBatch(scenario, batchNumber, reports, nowMs) + `; wrote ${written}`);
    batchNumber += 1;

    if (stopping) break;

    if (durationMinutes > 0) {
      const remainingMs = durationMinutes * 60_000 - (Date.now() - startedAt);
      if (remainingMs <= 0) break;
      await sleep(Math.min(intervalSeconds * 1_000, remainingMs));
      if (Date.now() - startedAt >= durationMinutes * 60_000) break;
    } else {
      await sleep(intervalSeconds * 1_000);
    }
  }

  console.log(`Stopped after ${batchNumber - 1} batch(es).`);
}

main().catch((error: unknown) => {
  console.error(`simulate-live failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
