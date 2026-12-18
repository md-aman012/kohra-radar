/** POST /v1/reports: validate a one-tap answer, recompute its interval, store it. */

import { randomUUID } from "node:crypto";
import {
  CITY,
  DEVICE_ID_MAX_LENGTH,
  MS_PER_MINUTE,
  REPORT_MAX_AGE_MIN,
  REPORT_MAX_FUTURE_SKEW_MIN,
  REPORT_TTL_SECONDS,
  computeReportInterval,
  isInsideBbox,
  roundCoord,
  type Landmark,
  type ReportCreatedResponse,
  type ReportMode,
} from "@kohra/core";
import { assertDeviceSalt, hashDeviceId } from "./device.js";
import {
  ApiError,
  errorToResponse,
  jsonResponse,
  parseJsonBody,
  type ApiResponse,
  type HttpApiEvent,
} from "./http.js";
import { PATNA_LANDMARKS } from "./landmarks.js";
import type { FogRepository, StoredReport } from "./repository.js";
import {
  optionalBooleanField,
  optionalNumberField,
  optionalStringField,
  requireFiniteNumber,
  requireInteger,
  requireString,
} from "./validation.js";

export interface SubmitReportDeps {
  repo: FogRepository;
  now: () => number;
  deviceSalt: string;
  landmarks?: readonly Landmark[];
}

function readObservedAtMs(body: Record<string, unknown>, nowMs: number): number {
  const observedAtMs =
    body.observedAtMs === undefined ? nowMs : requireInteger(body, "observedAtMs");
  if (observedAtMs > nowMs + REPORT_MAX_FUTURE_SKEW_MIN * MS_PER_MINUTE) {
    throw new ApiError(400, "INVALID_OBSERVED_AT", "observedAtMs is too far in the future");
  }
  if (observedAtMs <= nowMs - REPORT_MAX_AGE_MIN * MS_PER_MINUTE) {
    throw new ApiError(
      400,
      "REPORT_EXPIRED",
      "observedAtMs is at or beyond the 3-hour report window",
    );
  }
  return observedAtMs;
}

function readMode(body: Record<string, unknown>): ReportMode {
  const mode = requireString(body, "mode");
  if (mode !== "landmark" && mode !== "generic") {
    throw new ApiError(400, "INVALID_REPORT", "mode must be 'landmark' or 'generic'");
  }
  return mode;
}

export function createSubmitReportHandler(deps: SubmitReportDeps) {
  const deviceSalt = assertDeviceSalt(deps.deviceSalt);
  const landmarks = deps.landmarks ?? PATNA_LANDMARKS;

  return async (event: HttpApiEvent): Promise<ApiResponse> => {
    try {
      const body = parseJsonBody(event);

      const deviceId = requireString(body, "deviceId");
      if (deviceId.trim().length === 0 || deviceId.length > DEVICE_ID_MAX_LENGTH) {
        throw new ApiError(
          400,
          "INVALID_DEVICE_ID",
          `deviceId must be a non-blank string of at most ${DEVICE_ID_MAX_LENGTH} characters`,
        );
      }

      const lat = requireFiniteNumber(body, "lat");
      const lon = requireFiniteNumber(body, "lon");
      const accuracyM = requireFiniteNumber(body, "accuracyM");
      if (accuracyM < 0) {
        throw new ApiError(400, "INVALID_REPORT", "accuracyM must be >= 0");
      }
      const user = { lat, lon };
      if (!isInsideBbox(user, CITY.bbox)) {
        throw new ApiError(400, "OUTSIDE_SERVICE_AREA", "Report location is outside Patna");
      }

      const mode = readMode(body);
      const visibleLandmarkId = optionalStringField(body, "visibleLandmarkId");
      const notVisibleLandmarkId = optionalStringField(body, "notVisibleLandmarkId");
      const allVisible = optionalBooleanField(body, "allVisible");
      const noneVisible = optionalBooleanField(body, "noneVisible");
      const genericBand = optionalNumberField(body, "genericBand");

      const nowMs = deps.now();
      const observedAtMs = readObservedAtMs(body, nowMs);

      // Never trust client-computed distances or intervals: recompute from raw answers.
      const interval = computeReportInterval({
        mode,
        user,
        landmarks,
        visibleLandmarkId,
        notVisibleLandmarkId,
        allVisible,
        noneVisible,
        genericBand,
      });

      const id = randomUUID();
      const storedCoord = roundCoord(user);
      const stored: StoredReport = {
        id,
        lat: storedCoord.lat,
        lon: storedCoord.lon,
        accuracyM,
        mode,
        minM: interval.minM,
        maxM: interval.maxM,
        observedAtMs,
        source: "LIVE",
        deviceHash: hashDeviceId(deviceId, deviceSalt),
        receivedAtMs: nowMs,
      };
      const ttlEpochSeconds = Math.floor((observedAtMs + REPORT_TTL_SECONDS * 1000) / 1000);
      await deps.repo.putReport(stored, ttlEpochSeconds);

      const payload: ReportCreatedResponse = {
        id,
        source: "LIVE",
        mode,
        observedAtMs,
        receivedAtMs: nowMs,
        interval,
      };
      return jsonResponse(201, payload, { "cache-control": "no-store" });
    } catch (error) {
      return errorToResponse(error, "submit-report");
    }
  };
}
