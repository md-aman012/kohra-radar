/** Minimal typed client for the Kohra Radar HTTP API. */

import type {
  ApiErrorBody,
  FogResponse,
  LandmarksResponse,
  LatLon,
  ReportCreatedResponse,
  ReportSubmission,
  Source,
} from "@kohra/core";

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number | null;

  constructor(code: string, message: string, status: number | null = null) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
    this.status = status;
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

export function toApiClientError(error: unknown): ApiClientError {
  if (error instanceof ApiClientError) return error;
  return new ApiClientError(
    "NETWORK",
    error instanceof Error ? error.message : "Network request failed",
  );
}

export interface RequestOptions {
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  point?: LatLon;
}

const DEFAULT_TIMEOUT_MS = 15_000;

function parseErrorBody(body: unknown): ApiErrorBody | null {
  if (typeof body !== "object" || body === null) return null;
  const error = (body as { error?: unknown }).error;
  if (typeof error !== "object" || error === null) return null;
  const code = (error as { code?: unknown }).code;
  const message = (error as { message?: unknown }).message;
  if (typeof code !== "string" || typeof message !== "string") return null;
  return { error: { code, message } };
}

async function requestJson<T>(
  url: string,
  init: RequestInit,
  options: RequestOptions = {},
): Promise<T> {
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const external = options.signal;
  const onExternalAbort = () => controller.abort();
  if (external !== undefined) {
    if (external.aborted) controller.abort();
    else external.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    let response: Response;
    try {
      response = await fetchFn(url, { ...init, signal: controller.signal });
    } catch (error) {
      if (timedOut) {
        throw new ApiClientError("TIMEOUT", `Request timed out after ${timeoutMs} ms`);
      }
      if (isAbortError(error)) throw error;
      throw new ApiClientError(
        "NETWORK",
        error instanceof Error ? error.message : "Network request failed",
      );
    }

    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (!response.ok) {
      const envelope = parseErrorBody(body);
      throw new ApiClientError(
        envelope?.error.code ?? `HTTP_${response.status}`,
        envelope?.error.message ?? `Request failed with status ${response.status}`,
        response.status,
      );
    }

    return body as T;
  } finally {
    clearTimeout(timer);
    external?.removeEventListener("abort", onExternalAbort);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isBBox(value: unknown): boolean {
  return (
    isRecord(value) &&
    isFiniteNumber(value.south) &&
    isFiniteNumber(value.west) &&
    isFiniteNumber(value.north) &&
    isFiniteNumber(value.east)
  );
}

function isFogResponse(value: unknown, source: Source): value is FogResponse {
  if (!isRecord(value)) return false;
  if (value.source !== source) return false;
  if (!isFiniteNumber(value.generatedAtMs)) return false;
  if (!isRecord(value.city) || !isBBox(value.city.bbox)) return false;
  if (
    !isRecord(value.grid) ||
    !isFiniteNumber(value.grid.rows) ||
    !isFiniteNumber(value.grid.cols)
  ) {
    return false;
  }
  if (!Array.isArray(value.binEdgesM) || value.binEdgesM.length < 2) return false;
  if (!value.binEdgesM.every(isFiniteNumber)) return false;
  if (!isRecord(value.forecast) || typeof value.forecast.available !== "boolean") return false;
  if (!Array.isArray(value.cells)) return false;

  return value.cells.every((cell) => {
    if (!isRecord(cell)) return false;
    if (!isFiniteNumber(cell.index) || !isBBox(cell.bbox) || !isRecord(cell.center)) {
      return false;
    }
    if (!isFiniteNumber(cell.center.lat) || !isFiniteNumber(cell.center.lon)) return false;
    if (!isFiniteNumber(cell.medianM) || !isFiniteNumber(cell.confidence)) return false;
    if (!Array.isArray(cell.prior) || !Array.isArray(cell.posterior)) return false;
    return Array.isArray(cell.topReports);
  });
}

function isLandmarksResponse(value: unknown): value is LandmarksResponse {
  if (!isRecord(value)) return false;
  if (!isRecord(value.city) || !isBBox(value.city.bbox)) return false;
  if (!Array.isArray(value.landmarks)) return false;
  return value.landmarks.every((landmark) => {
    if (!isRecord(landmark)) return false;
    return (
      typeof landmark.id === "string" &&
      typeof landmark.name === "string" &&
      typeof landmark.type === "string" &&
      isFiniteNumber(landmark.lat) &&
      isFiniteNumber(landmark.lon) &&
      isFiniteNumber(landmark.prominence)
    );
  });
}

function isReportCreatedResponse(value: unknown): value is ReportCreatedResponse {
  if (!isRecord(value)) return false;
  if (typeof value.id !== "string") return false;
  if (value.source !== "LIVE" && value.source !== "SIM") return false;
  if (!isFiniteNumber(value.observedAtMs) || !isFiniteNumber(value.receivedAtMs)) return false;
  if (!isRecord(value.interval) || !isFiniteNumber(value.interval.minM)) return false;
  return value.interval.maxM === null || isFiniteNumber(value.interval.maxM);
}

export async function fetchFog(
  apiUrl: string,
  source: Source,
  options: RequestOptions = {},
): Promise<FogResponse> {
  const query = new URLSearchParams({ source });
  if (options.point !== undefined) {
    query.set("lat", String(options.point.lat));
    query.set("lon", String(options.point.lon));
  }
  const body = await requestJson<unknown>(
    `${apiUrl}/v1/fog?${query.toString()}`,
    { method: "GET", cache: "no-store", headers: { accept: "application/json" } },
    options,
  );
  if (!isFogResponse(body, source)) {
    throw new ApiClientError("BAD_RESPONSE", "Malformed fog response");
  }
  return body;
}

export async function fetchLandmarks(
  apiUrl: string,
  options: RequestOptions = {},
): Promise<LandmarksResponse> {
  const body = await requestJson<unknown>(
    `${apiUrl}/v1/landmarks`,
    { method: "GET", cache: "no-store", headers: { accept: "application/json" } },
    options,
  );
  if (!isLandmarksResponse(body)) {
    throw new ApiClientError("BAD_RESPONSE", "Malformed landmarks response");
  }
  return body;
}

export async function postReport(
  apiUrl: string,
  submission: ReportSubmission,
  options: RequestOptions = {},
): Promise<ReportCreatedResponse> {
  const body = await requestJson<unknown>(
    `${apiUrl}/v1/reports`,
    {
      method: "POST",
      cache: "no-store",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(submission),
    },
    options,
  );
  if (!isReportCreatedResponse(body)) {
    throw new ApiClientError("BAD_RESPONSE", "Malformed report response");
  }
  return body;
}
