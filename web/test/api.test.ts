import { describe, expect, it, vi } from "vitest";
import type {
  FogResponse,
  LandmarksResponse,
  ReportCreatedResponse,
  ReportSubmission,
  Source,
} from "@kohra/core";
import {
  ApiClientError,
  fetchFog,
  fetchLandmarks,
  isAbortError,
  postReport,
  toApiClientError,
} from "../src/lib/api.js";
import { CITY, fogFixture } from "./fixtures.js";

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function asFetch(fn: FetchLike): typeof fetch {
  return fn as unknown as typeof fetch;
}

function landmarksFixture(): LandmarksResponse {
  return {
    city: CITY,
    count: 1,
    attribution: "Map data © OpenStreetMap contributors, ODbL 1.0",
    landmarks: [
      {
        id: "lm-1",
        name: "Gandhi Maidan",
        type: "other",
        lat: 25.61,
        lon: 85.14,
        prominence: 0.8,
      },
    ],
  };
}

function createdFixture(): ReportCreatedResponse {
  return {
    id: "rep-1",
    source: "LIVE",
    mode: "landmark",
    observedAtMs: 1_700_000_000_000,
    receivedAtMs: 1_700_000_001_000,
    interval: { minM: 120, maxM: 260 },
  };
}

const API = "https://api.example.test";

describe("fetchFog", () => {
  it("requests the selected source and parses a valid response", async () => {
    const fetchFn = vi.fn<FetchLike>(async () => jsonResponse(fogFixture()));
    const result = await fetchFog(API, "LIVE", { fetchFn: asFetch(fetchFn) });

    expect(result.source).toBe("LIVE");
    expect(result.cells).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API}/v1/fog?source=LIVE`);
    expect(init.method).toBe("GET");
    expect(init.cache).toBe("no-store");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("requests SIM when asked", async () => {
    const fetchFn = vi.fn<FetchLike>(async () => jsonResponse(fogFixture({ source: "SIM" })));
    const result = await fetchFog(API, "SIM", { fetchFn: asFetch(fetchFn) });
    expect(result.source).toBe("SIM");
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${API}/v1/fog?source=SIM`);
  });

  it("rejects a response whose source does not match the request", async () => {
    const fetchFn = asFetch(async () => jsonResponse(fogFixture({ source: "LIVE" })));
    await expect(fetchFog(API, "SIM", { fetchFn })).rejects.toMatchObject({
      code: "BAD_RESPONSE",
      status: null,
    });
  });

  it("rejects malformed successful responses", async () => {
    const cases = [
      { ...fogFixture(), cells: "nope" },
      { ...fogFixture(), generatedAtMs: "yesterday" },
      fogFixture({ binEdgesM: [20] }),
      fogFixture({ grid: { rows: "24", cols: 24 } as unknown as FogResponse["grid"] }),
      {
        ...fogFixture(),
        cells: [{ ...fogFixture().cells[0], posterior: null }],
      },
      {
        ...fogFixture(),
        cells: [{ ...fogFixture().cells[0], center: { lat: 25.5 } }],
      },
    ];
    for (const body of cases) {
      const fetchFn = asFetch(async () => jsonResponse(body));
      await expect(fetchFog(API, "LIVE", { fetchFn })).rejects.toMatchObject({
        code: "BAD_RESPONSE",
      });
    }
  });

  it("surfaces the API error envelope with status and code", async () => {
    const fetchFn = asFetch(async () =>
      jsonResponse({ error: { code: "INVALID_SOURCE", message: "bad source" } }, 400),
    );
    const failure = await fetchFog(API, "LIVE", { fetchFn }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ApiClientError);
    expect(failure).toMatchObject({
      code: "INVALID_SOURCE",
      message: "bad source",
      status: 400,
    });
  });

  it("falls back to an HTTP status code when the error body is not an envelope", async () => {
    const fetchFn = asFetch(async () => new Response("gateway timeout", { status: 504 }));
    await expect(fetchFog(API, "LIVE", { fetchFn })).rejects.toMatchObject({
      code: "HTTP_504",
      status: 504,
    });
  });

  it("maps network failures to a NETWORK error", async () => {
    const fetchFn = asFetch(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(fetchFog(API, "LIVE", { fetchFn })).rejects.toMatchObject({
      code: "NETWORK",
      message: "fetch failed",
    });
  });

  it("times out slow requests", async () => {
    const fetchFn: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    await expect(
      fetchFog(API, "LIVE", { fetchFn: asFetch(fetchFn), timeoutMs: 10 }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("propagates an external abort as an AbortError", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchFn = asFetch(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          if (init.signal?.aborted) {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          }
        }),
    );
    const failure = await fetchFog(API, "LIVE", {
      fetchFn,
      signal: controller.signal,
    }).catch((e: unknown) => e);
    expect(isAbortError(failure)).toBe(true);
    expect(failure).not.toBeInstanceOf(ApiClientError);
  });
});

describe("fetchLandmarks", () => {
  it("parses the landmark list", async () => {
    const fetchFn = vi.fn<FetchLike>(async () => jsonResponse(landmarksFixture()));
    const result = await fetchLandmarks(API, { fetchFn: asFetch(fetchFn) });
    expect(result.landmarks[0]?.id).toBe("lm-1");
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${API}/v1/landmarks`);
    expect(fetchFn.mock.calls[0]?.[1].cache).toBe("no-store");
  });

  it("rejects malformed landmark payloads", async () => {
    const fetchFn = asFetch(async () =>
      jsonResponse({ ...landmarksFixture(), landmarks: [{ id: "lm-1", name: "X" }] }),
    );
    await expect(fetchLandmarks(API, { fetchFn })).rejects.toMatchObject({
      code: "BAD_RESPONSE",
    });
  });

  it("surfaces server errors", async () => {
    const fetchFn = asFetch(async () =>
      jsonResponse({ error: { code: "INTERNAL", message: "boom" } }, 500),
    );
    await expect(fetchLandmarks(API, { fetchFn })).rejects.toMatchObject({
      code: "INTERNAL",
      status: 500,
    });
  });
});

describe("postReport", () => {
  const submission: ReportSubmission = {
    deviceId: "0123456789abcdef0123456789abcdef",
    lat: 25.61,
    lon: 85.14,
    accuracyM: 12,
    mode: "landmark",
    noneVisible: true,
  };

  it("POSTs JSON and parses the created report", async () => {
    const fetchFn = vi.fn<FetchLike>(async () => jsonResponse(createdFixture(), 201));
    const created = await postReport(API, submission, { fetchFn: asFetch(fetchFn) });
    expect(created.interval).toEqual({ minM: 120, maxM: 260 });

    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API}/v1/reports`);
    expect(init.method).toBe("POST");
    expect(init.cache).toBe("no-store");
    expect(init.headers).toMatchObject({ "content-type": "application/json" });
    expect(JSON.parse(String(init.body))).toEqual(submission);
  });

  it("surfaces validation errors such as OUTSIDE_SERVICE_AREA", async () => {
    const fetchFn = asFetch(async () =>
      jsonResponse({ error: { code: "OUTSIDE_SERVICE_AREA", message: "outside Patna" } }, 400),
    );
    await expect(postReport(API, submission, { fetchFn })).rejects.toMatchObject({
      code: "OUTSIDE_SERVICE_AREA",
      status: 400,
    });
  });

  it("rejects malformed created responses", async () => {
    const bodies = [
      { ...createdFixture(), interval: { minM: 0, maxM: "unbounded" } },
      { ...createdFixture(), source: "OTHER" },
      { ...createdFixture(), id: 7 },
      null,
    ];
    for (const body of bodies) {
      const fetchFn = asFetch(async () => jsonResponse(body, 201));
      await expect(postReport(API, submission, { fetchFn })).rejects.toMatchObject({
        code: "BAD_RESPONSE",
      });
    }
  });

  it("accepts an unbounded interval", async () => {
    const fetchFn = asFetch(async () =>
      jsonResponse(
        { ...createdFixture(), source: "SIM" as Source, interval: { minM: 700, maxM: null } },
        201,
      ),
    );
    await expect(postReport(API, submission, { fetchFn })).resolves.toMatchObject({
      source: "SIM",
      interval: { minM: 700, maxM: null },
    });
  });
});

describe("error helpers", () => {
  it("recognises abort errors by name", () => {
    expect(isAbortError({ name: "AbortError" })).toBe(true);
    expect(isAbortError(new Error("x"))).toBe(false);
    expect(isAbortError(null)).toBe(false);
    expect(isAbortError("AbortError")).toBe(false);
  });

  it("wraps unknown errors as NETWORK ApiClientErrors", () => {
    const wrapped = toApiClientError(new Error("offline"));
    expect(wrapped).toBeInstanceOf(ApiClientError);
    expect(wrapped.code).toBe("NETWORK");
    expect(wrapped.message).toBe("offline");
    expect(toApiClientError(wrapped)).toBe(wrapped);
    expect(toApiClientError("weird").message).toBe("Network request failed");
  });
});
