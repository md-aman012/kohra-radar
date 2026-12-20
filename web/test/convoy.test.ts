import { describe, expect, it } from "vitest";
import {
  ensureRotatingVehicleId,
  formatRadarSpeedKmh,
  projectToRadarCanvas,
  riskColorHex,
} from "../src/lib/convoy-client.js";
import { normalizeWsUrl, readWebConfig } from "../src/lib/env.js";

describe("convoy client helpers", () => {
  it("normalises WebSocket URLs and exposes convoyWsUrl in readWebConfig", () => {
    expect(normalizeWsUrl("wss://abc.execute-api.ap-south-1.amazonaws.com/prod/")).toBe(
      "wss://abc.execute-api.ap-south-1.amazonaws.com/prod",
    );
    expect(normalizeWsUrl("https://not-a-ws.example.com")).toBeNull();
    expect(normalizeWsUrl("")).toBeNull();

    const cfg = readWebConfig({
      VITE_API_URL: "https://api.example.com/",
      VITE_CONVOY_WS_URL: "wss://ws.example.com/prod/",
      VITE_MAP_STYLE_URL: "https://maps.example.com/style",
    });
    expect(cfg.convoyWsUrl).toBe("wss://ws.example.com/prod");
  });

  it("rotates vehicle ID after 15 minutes and preserves it within window", () => {
    const t0 = 1_700_000_000_000;
    const first = ensureRotatingVehicleId(null, t0, "veh");
    expect(first.id.startsWith("veh-")).toBe(true);

    const same = ensureRotatingVehicleId(first, t0 + 10 * 60_000, "veh");
    expect(same.id).toBe(first.id);

    const rotated = ensureRotatingVehicleId(first, t0 + 16 * 60_000, "veh");
    expect(rotated.id).not.toBe(first.id);
    expect(rotated.createdAtMs).toBe(t0 + 16 * 60_000);
  });

  it("projects heading-up radar coordinates with ahead = up and clamps beyond maxRange", () => {
    const ahead = projectToRadarCanvas({
      alongTrackM: 250,
      crossTrackM: 0,
      maxRangeM: 500,
      radiusPx: 100,
      centerX: 150,
      centerY: 150,
    });
    expect(ahead).toEqual({ x: 150, y: 100, clamped: false });

    const right = projectToRadarCanvas({
      alongTrackM: 0,
      crossTrackM: 250,
      maxRangeM: 500,
      radiusPx: 100,
      centerX: 150,
      centerY: 150,
    });
    expect(right).toEqual({ x: 200, y: 150, clamped: false });

    const far = projectToRadarCanvas({
      alongTrackM: 1000,
      crossTrackM: 0,
      maxRangeM: 500,
      radiusPx: 100,
      centerX: 150,
      centerY: 150,
    });
    expect(far).toEqual({ x: 150, y: 50, clamped: true });
  });

  it("maps risk levels to colours and formats km/h speed", () => {
    expect(riskColorHex("critical")).toBe("#ef4444");
    expect(riskColorHex("warning")).toBe("#f97316");
    expect(riskColorHex("caution")).toBe("#facc15");
    expect(riskColorHex("none")).toBe("#38bdf8");
    expect(formatRadarSpeedKmh(20)).toBe("72 km/h");
  });
});
