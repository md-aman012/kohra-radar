import { describe, expect, it } from "vitest";
import {
  MAPLIBRE_DEMO_STYLE_URL,
  normalizeApiUrl,
  readWebConfig,
  resolveMapStyle,
} from "../src/lib/env.js";

describe("normalizeApiUrl", () => {
  it("trims whitespace and strips trailing slashes", () => {
    expect(normalizeApiUrl("  https://abc.execute-api.ap-south-1.amazonaws.com/  ")).toBe(
      "https://abc.execute-api.ap-south-1.amazonaws.com",
    );
    expect(normalizeApiUrl("http://localhost:8787///")).toBe("http://localhost:8787");
  });

  it("returns null for empty or missing values", () => {
    expect(normalizeApiUrl(undefined)).toBeNull();
    expect(normalizeApiUrl(null)).toBeNull();
    expect(normalizeApiUrl("")).toBeNull();
    expect(normalizeApiUrl("   ")).toBeNull();
    expect(normalizeApiUrl("/")).toBeNull();
  });
});

describe("resolveMapStyle", () => {
  it("uses the configured URL without a fallback flag", () => {
    expect(
      resolveMapStyle(" https://maps.geo.ap-south-1.amazonaws.com/style?key=k ", true),
    ).toEqual({
      url: "https://maps.geo.ap-south-1.amazonaws.com/style?key=k",
      isDevFallback: false,
    });
    expect(resolveMapStyle("https://maps.example/style", false)).toEqual({
      url: "https://maps.example/style",
      isDevFallback: false,
    });
  });

  it("falls back to the public demo style only in dev", () => {
    expect(resolveMapStyle(undefined, true)).toEqual({
      url: MAPLIBRE_DEMO_STYLE_URL,
      isDevFallback: true,
    });
    expect(resolveMapStyle("   ", true)).toEqual({
      url: MAPLIBRE_DEMO_STYLE_URL,
      isDevFallback: true,
    });
  });

  it("never silently uses demo tiles in production builds", () => {
    expect(resolveMapStyle(undefined, false)).toEqual({ url: null, isDevFallback: false });
    expect(resolveMapStyle("", false)).toEqual({ url: null, isDevFallback: false });
  });
});

describe("readWebConfig", () => {
  it("reads both env vars and normalizes the API URL", () => {
    const config = readWebConfig({
      VITE_API_URL: "https://api.example.test/",
      VITE_MAP_STYLE_URL: "https://maps.example.test/style?key=abc",
      DEV: false,
    });
    expect(config).toEqual({
      apiUrl: "https://api.example.test",
      convoyWsUrl: null,
      mapStyleUrl: "https://maps.example.test/style?key=abc",
      mapStyleIsDevFallback: false,
    });
  });

  it("reports missing configuration honestly", () => {
    expect(readWebConfig({ DEV: false })).toEqual({
      apiUrl: null,
      convoyWsUrl: null,
      mapStyleUrl: null,
      mapStyleIsDevFallback: false,
    });
  });

  it("uses the dev fallback style in dev when unset", () => {
    expect(readWebConfig({ DEV: true, VITE_API_URL: "http://localhost:8787" })).toEqual({
      apiUrl: "http://localhost:8787",
      convoyWsUrl: null,
      mapStyleUrl: MAPLIBRE_DEMO_STYLE_URL,
      mapStyleIsDevFallback: true,
    });
  });
});
