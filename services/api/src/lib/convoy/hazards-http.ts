/**
 * HTTP handlers for Convoy hazards:
 * - GET  /v1/hazards?lat&lon[&radiusM]
 * - POST /v1/hazards
 */

import { randomUUID } from "node:crypto";
import {
  CONVOY_HAZARD_RADIUS_M,
  CONVOY_HAZARD_TTL_SECONDS,
  haversineMeters,
  type HazardRecord,
} from "@kohra/core";
import {
  ApiError,
  errorToResponse,
  jsonResponse,
  parseJsonBody,
  type ApiResponse,
  type HttpApiEvent,
} from "../http.js";
import type { ConvoyRepository } from "./repository.js";
import { ConvoyValidationError, logConvoyEvent, validateHazardPayload } from "./validation.js";

export interface HazardsHttpDeps {
  repo: ConvoyRepository;
  now: () => number;
  makeId?: () => string;
}

export function createListHazardsHandler(deps: HazardsHttpDeps) {
  return async (event: HttpApiEvent): Promise<ApiResponse> => {
    const startMs = deps.now();
    try {
      const nowEpochS = Math.floor(startMs / 1000);
      const latRaw = event.queryStringParameters?.lat;
      const lonRaw = event.queryStringParameters?.lon;
      const radiusRaw = event.queryStringParameters?.radiusM;

      let filterCenter: { lat: number; lon: number } | null = null;
      if (latRaw !== undefined || lonRaw !== undefined) {
        const lat = Number(latRaw);
        const lon = Number(lonRaw);
        if (
          !Number.isFinite(lat) ||
          !Number.isFinite(lon) ||
          lat < -90 ||
          lat > 90 ||
          lon < -180 ||
          lon > 180
        ) {
          throw new ApiError(400, "INVALID_COORD", "lat and lon must be valid finite numbers");
        }
        filterCenter = { lat, lon };
      }

      let radiusM = CONVOY_HAZARD_RADIUS_M;
      if (radiusRaw !== undefined && radiusRaw !== "") {
        const parsed = Number(radiusRaw);
        if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 50_000) {
          throw new ApiError(400, "INVALID_RADIUS", "radiusM must be between 1 and 50000");
        }
        radiusM = parsed;
      }

      if (filterCenter === null) {
        throw new ApiError(400, "INVALID_COORD", "lat and lon are required for nearby hazards");
      }
      const active = await deps.repo.listActiveHazards(nowEpochS, filterCenter, radiusM);
      const filtered =
        filterCenter === null
          ? active
          : active.filter((h) => haversineMeters(filterCenter, h) <= radiusM);

      logConvoyEvent({
        handler: "http-list-hazards",
        ok: true,
        count: filtered.length,
        durationMs: deps.now() - startMs,
      });

      return jsonResponse(
        200,
        {
          generatedAtMs: startMs,
          count: filtered.length,
          hazards: filtered,
        },
        { "cache-control": "no-store" },
      );
    } catch (error) {
      return errorToResponse(error, "list-hazards");
    }
  };
}

export function createPostHazardHandler(deps: HazardsHttpDeps) {
  const makeId = deps.makeId ?? randomUUID;

  return async (event: HttpApiEvent): Promise<ApiResponse> => {
    const startMs = deps.now();
    try {
      const obj = parseJsonBody(event);
      let msg;
      try {
        msg = validateHazardPayload(obj);
      } catch (err) {
        if (err instanceof ConvoyValidationError) {
          throw new ApiError(400, err.code, err.message);
        }
        throw err;
      }

      const nowEpochS = Math.floor(startMs / 1000);
      const hazard: HazardRecord = {
        id: msg.id ?? makeId(),
        type: msg.type,
        lat: msg.lat,
        lon: msg.lon,
        headingDeg: msg.headingDeg,
        source: msg.source,
        tsMs: startMs,
        expiresAt: nowEpochS + CONVOY_HAZARD_TTL_SECONDS,
      };
      await deps.repo.putHazard(hazard);

      logConvoyEvent({
        handler: "http-post-hazard",
        ok: true,
        type: hazard.type,
        source: hazard.source,
        durationMs: deps.now() - startMs,
      });

      return jsonResponse(201, { hazard });
    } catch (error) {
      return errorToResponse(error, "post-hazard");
    }
  };
}
