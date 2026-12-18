import { describe, expect, it, vi } from "vitest";
import { CITY } from "@kohra/core";
import {
  buildForecastSamplePoints,
  buildOpenMeteoUrl,
  fetchOpenMeteoForecast,
  parseOpenMeteoResponse,
} from "../src/lib/forecast.js";

const HOUR_MS = 3_600_000;
const NOW = Date.UTC(2026, 11, 18, 16, 35, 0);

function openMeteoHourly(
  startMs: number,
  visibilityByHour: Array<number | null>,
): { hourly: { time: string[]; visibility: Array<number | null> } } {
  const time: string[] = [];
  const visibility: Array<number | null> = [];
  for (let i = 0; i < visibilityByHour.length; i++) {
    const iso = new Date(startMs + i * HOUR_MS).toISOString().slice(0, 16);
    time.push(iso);
    visibility.push(visibilityByHour[i] ?? null);
  }
  return { hourly: { time, visibility } };
}

describe("forecast sample grid", () => {
  it("builds 9 distinct points inside the Patna bbox (3x3 sub-grid centres)", () => {
    const points = buildForecastSamplePoints();
    expect(points).toHaveLength(9);
    expect(new Set(points.map((p) => `${p.lat},${p.lon}`)).size).toBe(9);
    for (const point of points) {
      expect(point.lat).toBeGreaterThan(CITY.bbox.south);
      expect(point.lat).toBeLessThan(CITY.bbox.north);
      expect(point.lon).toBeGreaterThan(CITY.bbox.west);
      expect(point.lon).toBeLessThan(CITY.bbox.east);
    }
    // The middle point is the bbox centre (not necessarily CITY.center).
    const center = points[4];
    expect(center?.lat).toBeCloseTo((CITY.bbox.south + CITY.bbox.north) / 2, 4);
    expect(center?.lon).toBeCloseTo((CITY.bbox.west + CITY.bbox.east) / 2, 4);
  });

  it("supports a 1x1 grid at the bbox centre and rejects bad grid sizes", () => {
    const points = buildForecastSamplePoints(CITY.bbox, 1);
    expect(points).toHaveLength(1);
    expect(points[0]?.lat).toBeCloseTo((CITY.bbox.south + CITY.bbox.north) / 2, 5);
    expect(points[0]?.lon).toBeCloseTo((CITY.bbox.west + CITY.bbox.east) / 2, 5);
    expect(() => buildForecastSamplePoints(CITY.bbox, 0)).toThrow();
    expect(() => buildForecastSamplePoints(CITY.bbox, 2.5)).toThrow();
  });

  it("builds the Open-Meteo URL for one multi-location hourly visibility request", () => {
    const url = new URL(buildOpenMeteoUrl(buildForecastSamplePoints()));
    expect(url.origin + url.pathname).toBe("https://api.open-meteo.com/v1/forecast");
    expect(url.searchParams.get("hourly")).toBe("visibility");
    expect(url.searchParams.get("forecast_days")).toBe("2");
    expect(url.searchParams.get("timezone")).toBe("UTC");
    expect(url.searchParams.get("latitude")?.split(",")).toHaveLength(9);
    expect(url.searchParams.get("longitude")?.split(",")).toHaveLength(9);
  });
});

describe("parseOpenMeteoResponse", () => {
  const points: [{ lat: number; lon: number }, { lat: number; lon: number }] = [
    { lat: 25.56, lon: 85.07 },
    { lat: 25.61, lon: 85.13 },
  ];

  it("picks the hourly visibility closest to the current UTC hour", () => {
    const start = Date.UTC(2026, 11, 18, 14, 0, 0);
    const payload = [
      openMeteoHourly(start, [1000, 1500, 2500, 4000]),
      openMeteoHourly(start, [500, 700, 900, 1100]),
    ];
    const forecast = parseOpenMeteoResponse(payload, points, NOW); // 16:35 -> hour 16:00
    expect(forecast.provider).toBe("open-meteo");
    expect(forecast.fetchedAtMs).toBe(NOW);
    expect(forecast.samples).toEqual([
      { lat: 25.56, lon: 85.07, visibilityM: 2500 },
      { lat: 25.61, lon: 85.13, visibilityM: 900 },
    ]);
  });

  it("ignores invalid visibility values and keeps valid sample points", () => {
    const start = Date.UTC(2026, 11, 18, 16, 0, 0);
    // First location's 16:00 value is null (dropped); second location's 15:00 value is 0
    // (dropped) and its 16:00 value is valid.
    const payload = [
      openMeteoHourly(start, [null, 1200]),
      openMeteoHourly(start - HOUR_MS, [0, 800]),
    ];
    const forecast = parseOpenMeteoResponse(payload, points, NOW);
    expect(forecast.samples).toEqual([{ lat: 25.61, lon: 85.13, visibilityM: 800 }]);
  });

  it("accepts a single-location object response and timestamps with explicit zones", () => {
    const payload = {
      hourly: {
        time: ["2026-12-18T15:00Z", "2026-12-18T16:00:00Z", "2026-12-18T17:00:00+00:00"],
        visibility: [100, 1234.5, 9999],
      },
    };
    const forecast = parseOpenMeteoResponse(payload, [points[0]], NOW);
    expect(forecast.samples).toEqual([{ lat: 25.56, lon: 85.07, visibilityM: 1234.5 }]);
  });

  it("rejects responses with the wrong location count or no usable values", () => {
    const start = Date.UTC(2026, 11, 18, 16, 0, 0);
    expect(() => parseOpenMeteoResponse([openMeteoHourly(start, [1000])], points, NOW)).toThrow(
      /location/,
    );
    expect(() =>
      parseOpenMeteoResponse(
        [openMeteoHourly(start, [null]), openMeteoHourly(start, [null])],
        points,
        NOW,
      ),
    ).toThrow(/no usable visibility/);
    expect(() => parseOpenMeteoResponse([{ hourly: {} }, { hourly: {} }], points, NOW)).toThrow(
      /no usable visibility/,
    );
  });

  it("rejects the nearest hour when it is more than one hour away", () => {
    const start = Date.UTC(2026, 11, 17, 0, 0, 0);
    const payload = [openMeteoHourly(start, [1000]), openMeteoHourly(start, [1000])];
    expect(() => parseOpenMeteoResponse(payload, points, NOW)).toThrow(/no usable visibility/);
  });
});

describe("fetchOpenMeteoForecast", () => {
  it("calls Open-Meteo once with an identifying User-Agent and parses the response", async () => {
    const start = Date.UTC(2026, 11, 18, 16, 0, 0);
    const points = buildForecastSamplePoints();
    // NOW is 16:35 UTC; 16:00 is the selected hour with visibility 1800 m.
    const payload = points.map(() => openMeteoHourly(start - HOUR_MS, [2000, 1800]));
    const fakeFetch = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const forecast = await fetchOpenMeteoForecast(NOW, fakeFetch);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    const [url, init] = fakeFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("api.open-meteo.com/v1/forecast");
    expect(init.headers).toMatchObject({ "User-Agent": expect.stringContaining("KohraRadar") });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(forecast.samples).toHaveLength(9);
    expect(forecast.samples.every((sample) => sample.visibilityM === 1800)).toBe(true);
  });

  it("throws on a non-2xx response", async () => {
    const fakeFetch = vi.fn(async () => new Response("capacity", { status: 503 }));
    await expect(fetchOpenMeteoForecast(NOW, fakeFetch)).rejects.toThrow(/HTTP 503/);
  });
});
