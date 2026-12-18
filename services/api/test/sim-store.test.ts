import { describe, expect, it } from "vitest";
import { REPORT_TTL_SECONDS, type FusionReport } from "@kohra/core";
import {
  simulatedDeviceHash,
  toStoredSimulatedReport,
  writeSimulatedReports,
} from "../src/lib/sim-store.js";
import { InMemoryFogRepository, NOW } from "./helpers.js";

function simReport(overrides: Partial<FusionReport> = {}): FusionReport {
  return {
    id: "sim-test-1",
    lat: 25.61506,
    lon: 85.14006,
    accuracyM: 20,
    mode: "generic",
    minM: 100,
    maxM: 200,
    observedAtMs: NOW - 5 * 60_000,
    source: "SIM",
    ...overrides,
  };
}

describe("simulated report storage", () => {
  it("converts a SIM report to the stored shape with rounded coordinates and a 3-hour TTL", () => {
    const report = simReport();
    const stored = toStoredSimulatedReport(report, NOW);

    expect(stored.report.source).toBe("SIM");
    expect(stored.report.lat).toBe(25.6151);
    expect(stored.report.lon).toBe(85.1401);
    expect(stored.report.accuracyM).toBe(report.accuracyM);
    expect(stored.report.mode).toBe(report.mode);
    expect(stored.report.minM).toBe(report.minM);
    expect(stored.report.maxM).toBe(report.maxM);
    expect(stored.report.observedAtMs).toBe(report.observedAtMs);
    expect(stored.report.receivedAtMs).toBe(NOW);
    expect(stored.report.deviceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.report.deviceHash).toBe(simulatedDeviceHash(report.id));
    expect(stored.ttlEpochSeconds).toBe(
      Math.floor((report.observedAtMs + REPORT_TTL_SECONDS * 1_000) / 1_000),
    );
  });

  it("refuses to store a LIVE report", () => {
    expect(() => toStoredSimulatedReport(simReport({ source: "LIVE" }), NOW)).toThrow(/SIM/);
  });

  it("writes every report to the repository as SIM without touching the forecast", async () => {
    const repo = new InMemoryFogRepository();
    const reports = [
      simReport({ id: "sim-a" }),
      simReport({ id: "sim-b" }),
      simReport({ id: "sim-c" }),
    ];

    await expect(writeSimulatedReports(repo, reports, NOW, 2)).resolves.toBe(3);

    const entries = repo.entries();
    expect(entries).toHaveLength(3);
    expect(entries.map((entry) => entry.report.id).sort()).toEqual(["sim-a", "sim-b", "sim-c"]);
    for (const entry of entries) {
      expect(entry.report.source).toBe("SIM");
      expect(entry.report.receivedAtMs).toBe(NOW);
      expect(entry.report.deviceHash).toBe(simulatedDeviceHash(entry.report.id));
      expect(entry.ttlEpochSeconds).toBe(
        Math.floor((entry.report.observedAtMs + REPORT_TTL_SECONDS * 1_000) / 1_000),
      );
    }
    expect(repo.forecast).toBeNull();
    expect(repo.putForecastCalls).toBe(0);
  });

  it("rejects invalid batch sizes", async () => {
    const repo = new InMemoryFogRepository();
    await expect(writeSimulatedReports(repo, [], NOW, 0)).rejects.toThrow(RangeError);
    await expect(writeSimulatedReports(repo, [], NOW, 1.5)).rejects.toThrow(RangeError);
  });
});
