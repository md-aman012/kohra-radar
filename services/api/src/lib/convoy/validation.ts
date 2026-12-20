/**
 * Shared types and JSON-message validation for Convoy Guard WebSocket & HTTP handlers.
 * Never logs raw coordinates.
 */

import {
  CONVOY_DEFAULT_NEIGHBOUR_RADIUS_M,
  CONVOY_MAX_SPEED_MS,
  CONVOY_MAX_WS_PAYLOAD_BYTES,
  CONVOY_REGION_BBOX,
  isInsideBbox,
  roundConvoyCoord,
  type HazardType,
  type Source,
} from "@kohra/core";

export interface WebSocketEvent {
  requestContext: {
    connectionId: string;
    domainName: string;
    stage: string;
    routeKey?: string;
    eventType?: string;
  };
  body?: string | null;
  isBase64Encoded?: boolean;
  queryStringParameters?: Record<string, string | undefined> | null;
}

export interface WsResponse {
  statusCode: number;
  body?: string;
}

export interface ParsedPosMessage {
  action: "pos";
  vehicleId: string;
  lat: number;
  lon: number;
  speedMs: number;
  headingDeg: number;
  accuracyM: number;
  tsMs: number;
  source: Source;
  radiusM: number;
}

export interface ParsedHazardMessage {
  action: "hazard";
  id?: string;
  type: HazardType;
  lat: number;
  lon: number;
  headingDeg: number | null;
  source: Source;
}

export interface ParsedPingMessage {
  action: "ping";
  clientTs?: number;
}

export class ConvoyValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ConvoyValidationError";
    this.code = code;
  }
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const VALID_HAZARD_TYPES = new Set<HazardType>(["stopped_vehicle", "accident", "obstruction"]);
const MAX_POS_PAST_MS = 60_000;
const MAX_POS_FUTURE_MS = 10_000;
const MIN_RADIUS_M = 50;
const MAX_RADIUS_M = 2000;

function decodeBody(event: { body?: string | null; isBase64Encoded?: boolean }): string {
  const raw = event.body;
  if (typeof raw !== "string" || raw.length === 0) {
    throw new ConvoyValidationError("INVALID_JSON", "Message body must be a JSON object");
  }
  let text = raw;
  if (event.isBase64Encoded) {
    try {
      text = Buffer.from(raw, "base64").toString("utf8");
    } catch {
      throw new ConvoyValidationError("INVALID_JSON", "Message body is not valid base64");
    }
  }
  if (Buffer.byteLength(text, "utf8") > CONVOY_MAX_WS_PAYLOAD_BYTES) {
    throw new ConvoyValidationError("PAYLOAD_TOO_LARGE", "Message exceeds 2 KB limit");
  }
  return text;
}

export function parseWsJsonObject(event: {
  body?: string | null;
  isBase64Encoded?: boolean;
}): Record<string, unknown> {
  const text = decodeBody(event);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ConvoyValidationError("INVALID_JSON", "Message body is not valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ConvoyValidationError("INVALID_JSON", "Message body must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function requireFiniteNumber(obj: Record<string, unknown>, key: string): number {
  const value = obj[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ConvoyValidationError("INVALID_FIELD", `${key} must be a finite number`);
  }
  return value;
}

function parseSource(raw: unknown): Source {
  if (raw === undefined || raw === null) return "LIVE";
  if (raw === "LIVE" || raw === "SIM") return raw;
  throw new ConvoyValidationError("INVALID_SOURCE", "source must be LIVE or SIM");
}

function validateRegionCoord(lat: number, lon: number): { lat: number; lon: number } {
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new ConvoyValidationError("INVALID_COORD", "lat/lon out of range");
  }
  if (!isInsideBbox({ lat, lon }, CONVOY_REGION_BBOX)) {
    throw new ConvoyValidationError(
      "OUTSIDE_SERVICE_AREA",
      "Position is outside the Patna convoy region",
    );
  }
  return roundConvoyCoord({ lat, lon });
}

export function validatePosPayload(obj: Record<string, unknown>, nowMs: number): ParsedPosMessage {
  const vehicleId = obj.vehicleId;
  if (typeof vehicleId !== "string" || !VALID_ID_RE.test(vehicleId)) {
    throw new ConvoyValidationError(
      "INVALID_VEHICLE_ID",
      "vehicleId must be 1-64 characters matching [a-zA-Z0-9_-]",
    );
  }

  const rawLat = requireFiniteNumber(obj, "lat");
  const rawLon = requireFiniteNumber(obj, "lon");
  const { lat, lon } = validateRegionCoord(rawLat, rawLon);

  const speedMs = requireFiniteNumber(obj, "speedMs");
  if (speedMs < 0 || speedMs > CONVOY_MAX_SPEED_MS) {
    throw new ConvoyValidationError(
      "INVALID_SPEED",
      `speedMs must be between 0 and ${CONVOY_MAX_SPEED_MS}`,
    );
  }

  const headingDeg = requireFiniteNumber(obj, "headingDeg");
  if (headingDeg < 0 || headingDeg >= 360) {
    throw new ConvoyValidationError("INVALID_HEADING", "headingDeg must be in [0, 360)");
  }

  const accuracyM = requireFiniteNumber(obj, "accuracyM");
  if (accuracyM < 0 || accuracyM > 1000) {
    throw new ConvoyValidationError("INVALID_ACCURACY", "accuracyM must be between 0 and 1000");
  }

  let tsMs = nowMs;
  if (obj.ts !== undefined && obj.ts !== null) {
    const rawTs = requireFiniteNumber(obj, "ts");
    if (rawTs < nowMs - MAX_POS_PAST_MS || rawTs > nowMs + MAX_POS_FUTURE_MS) {
      throw new ConvoyValidationError("INVALID_TIMESTAMP", "ts is outside allowed clock window");
    }
    tsMs = Math.trunc(rawTs);
  }

  let radiusM = CONVOY_DEFAULT_NEIGHBOUR_RADIUS_M;
  if (obj.radiusM !== undefined && obj.radiusM !== null) {
    const rawRadius = requireFiniteNumber(obj, "radiusM");
    if (rawRadius < MIN_RADIUS_M || rawRadius > MAX_RADIUS_M) {
      throw new ConvoyValidationError(
        "INVALID_RADIUS",
        `radiusM must be between ${MIN_RADIUS_M} and ${MAX_RADIUS_M}`,
      );
    }
    radiusM = rawRadius;
  }

  return {
    action: "pos",
    vehicleId,
    lat,
    lon,
    speedMs,
    headingDeg,
    accuracyM,
    tsMs,
    source: parseSource(obj.source),
    radiusM,
  };
}

export function validateHazardPayload(obj: Record<string, unknown>): ParsedHazardMessage {
  const type = obj.type;
  if (typeof type !== "string" || !VALID_HAZARD_TYPES.has(type as HazardType)) {
    throw new ConvoyValidationError(
      "INVALID_HAZARD_TYPE",
      "type must be stopped_vehicle, accident, or obstruction",
    );
  }

  const rawLat = requireFiniteNumber(obj, "lat");
  const rawLon = requireFiniteNumber(obj, "lon");
  const { lat, lon } = validateRegionCoord(rawLat, rawLon);

  let headingDeg: number | null = null;
  if (obj.headingDeg !== undefined && obj.headingDeg !== null) {
    const rawHeading = requireFiniteNumber(obj, "headingDeg");
    if (rawHeading < 0 || rawHeading >= 360) {
      throw new ConvoyValidationError("INVALID_HEADING", "headingDeg must be in [0, 360)");
    }
    headingDeg = rawHeading;
  }

  let id: string | undefined;
  if (obj.id !== undefined && obj.id !== null) {
    if (typeof obj.id !== "string" || !VALID_ID_RE.test(obj.id)) {
      throw new ConvoyValidationError(
        "INVALID_ID",
        "id must be 1-64 characters matching [a-zA-Z0-9_-]",
      );
    }
    id = obj.id;
  }

  return {
    action: "hazard",
    ...(id !== undefined ? { id } : {}),
    type: type as HazardType,
    lat,
    lon,
    headingDeg,
    source: parseSource(obj.source),
  };
}

export function validatePingPayload(obj: Record<string, unknown>): ParsedPingMessage {
  let clientTs: number | undefined;
  if (obj.ts !== undefined && obj.ts !== null) {
    if (typeof obj.ts === "number" && Number.isFinite(obj.ts)) {
      clientTs = obj.ts;
    }
  }
  return { action: "ping", ...(clientTs !== undefined ? { clientTs } : {}) };
}

export function logConvoyEvent(payload: Record<string, unknown>): void {
  console.log(JSON.stringify(payload));
}
