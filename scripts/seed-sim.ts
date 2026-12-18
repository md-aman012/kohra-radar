/**
 * Seed deterministic SIMULATED reports into the DynamoDB SIM partition.
 *
 * Dry-run by default: nothing is written unless --write is passed. Only
 * pk=REPORT#SIM with source="SIM" is touched; REPORT#LIVE is never modified.
 *
 * Usage: npm run seed-sim -- --write --scenario=river_fog --count=120
 */

import { parseArgs } from "node:util";
import { createSimulatedReports } from "@kohra/core";
import { DynamoFogRepository } from "../services/api/src/lib/repository.js";
import { describeReports, parseIntegerOption, parseNowMs, parseScenario } from "./lib/sim-cli.js";
import { writeSimulatedReports } from "../services/api/src/lib/sim-store.js";

const USAGE = `Seed the SIM partition with deterministic simulated reports.

Usage:
  npm run seed-sim -- [options]

Options:
  --scenario=river_fog   clear | river_fog | dense_centre | patchy (default: river_fog)
  --count=120            Number of simulated reports (default: 120)
  --seed=7               PRNG seed; same scenario/seed/count/now is repeatable
  --max-age-min=150      Spread report ages over [0, max-age-min); must be < 180
  --now=<ISO date>       Fixed clock for reproducible output (default: current time)
  --table=<name>         DynamoDB table name (or TABLE_NAME environment variable)
  --region=ap-south-1    AWS region (default: ap-south-1)
  --write                Actually write to DynamoDB (without it: dry-run only)
  --help                 Show this help

Safety: writes only pk=REPORT#SIM with source="SIM"; never touches REPORT#LIVE.`;

const TABLE_NAME_PATTERN = /^[A-Za-z0-9_.-]{3,255}$/;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      scenario: { type: "string", default: "river_fog" },
      count: { type: "string", default: "120" },
      seed: { type: "string", default: "7" },
      "max-age-min": { type: "string", default: "150" },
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
  const count = parseIntegerOption(values.count ?? "120", "count", 0, 10_000);
  const seed = parseIntegerOption(values.seed ?? "7", "seed", 0, 2_147_483_647);
  const maxAgeMin = parseIntegerOption(values["max-age-min"] ?? "150", "max-age-min", 0, 179);
  const region = values.region ?? "ap-south-1";
  const nowMs = parseNowMs(values.now, Date.now());

  const reports = createSimulatedReports({ scenario, count, nowMs, seed, maxAgeMin });

  console.log("Kohra Radar seed-sim (SIMULATED demo data)");
  console.log(describeReports(scenario, reports, nowMs).join("\n"));

  if (values.write !== true) {
    console.log(
      "\nDry run: nothing was written. Re-run with --write and --table=<name> (or TABLE_NAME) to store in DynamoDB.",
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
  const startedAt = Date.now();
  console.log(`\nWriting ${reports.length} SIM report(s) to ${tableName} in ${region}...`);
  const written = await writeSimulatedReports(repo, reports, nowMs);
  console.log(`Wrote ${written} SIM report(s) in ${Date.now() - startedAt} ms.`);
}

main().catch((error: unknown) => {
  console.error(`seed-sim failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
