import { describe, expect, it } from "vitest";
import { formatConvoyScenarioTable, RISK_ORDER, runConvoyScenarioTable } from "../src/index.js";

describe("convoy scenario table", () => {
  it("prints risk table and shows fog tightening risk margins", () => {
    const rows = runConvoyScenarioTable();
    const table = formatConvoyScenarioTable(rows);
    console.log(`\n${table}\n`);

    const byLabel = new Map(rows.map((r) => [r.label, r]));
    expect(byLabel.get("Cruise (clear)")?.assessment.level).toBe("none");
    expect(byLabel.get("Hard brake ahead (clear)")?.assessment.level).toBe("critical");
    expect(byLabel.get("Cruise (thick fog 80 m)")?.assessment.level).toBe("caution");

    const closingClear = byLabel.get("Closing (clear)")?.assessment.level ?? "none";
    const closingFog = byLabel.get("Closing (thick fog 100 m)")?.assessment.level ?? "none";
    expect(RISK_ORDER[closingFog]).toBeGreaterThanOrEqual(RISK_ORDER[closingClear]);
    expect(byLabel.get("Closing (no fog data)")?.assessment.fogAdjusted).toBe(false);
  });
});
