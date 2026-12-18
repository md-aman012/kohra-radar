/**
 * Storage helper for the SIMULATED seeding scripts.
 *
 * SIM reports use the same DynamoDB item shape as LIVE reports, but only ever go
 * to pk=REPORT#SIM with source="SIM". They are clearly demo data.
 */

import { createHash } from "node:crypto";
import { REPORT_TTL_SECONDS, roundCoord, type FusionReport } from "@kohra/core";
import type { FogRepository, StoredReport } from "./repository.js";

export interface StoredSimulatedReport {
  report: StoredReport;
  ttlEpochSeconds: number;
}

/**
 * Synthetic, non-reversible device label for SIM records. There is no real device
 * behind it, so it is a plain SHA-256 of the generated report id (no secret salt).
 */
export function simulatedDeviceHash(reportId: string): string {
  return createHash("sha256").update("kohra-simulated-device:").update(reportId).digest("hex");
}

export function ttlEpochSecondsFor(observedAtMs: number): number {
  return Math.floor((observedAtMs + REPORT_TTL_SECONDS * 1_000) / 1_000);
}

export function toStoredSimulatedReport(
  report: FusionReport,
  receivedAtMs: number,
): StoredSimulatedReport {
  if (report.source !== "SIM") {
    throw new Error("Simulation scripts may only store SIM reports");
  }
  const storedCoord = roundCoord({ lat: report.lat, lon: report.lon });
  return {
    report: {
      id: report.id,
      lat: storedCoord.lat,
      lon: storedCoord.lon,
      accuracyM: report.accuracyM,
      mode: report.mode,
      minM: report.minM,
      maxM: report.maxM,
      observedAtMs: report.observedAtMs,
      source: "SIM",
      deviceHash: simulatedDeviceHash(report.id),
      receivedAtMs,
    },
    ttlEpochSeconds: ttlEpochSecondsFor(report.observedAtMs),
  };
}

/** Write SIM reports in small concurrent batches. Returns the number written. */
export async function writeSimulatedReports(
  repo: FogRepository,
  reports: readonly FusionReport[],
  receivedAtMs: number,
  batchSize: number = 10,
): Promise<number> {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new RangeError("batchSize must be a positive integer");
  }
  let written = 0;
  for (let start = 0; start < reports.length; start += batchSize) {
    const batch = reports
      .slice(start, start + batchSize)
      .map((report) => toStoredSimulatedReport(report, receivedAtMs));
    await Promise.all(
      batch.map(({ report, ttlEpochSeconds }) => repo.putReport(report, ttlEpochSeconds)),
    );
    written += batch.length;
  }
  return written;
}
