/**
 * WebSocket `hazard` handler:
 * Writes hazard to Hazards table (TTL 30 min) and pushes to active connections
 * within 2 km whose heading brings them towards the hazard.
 */

import { randomUUID } from "node:crypto";
import {
  CONVOY_HAZARD_TTL_SECONDS,
  CONVOY_MAX_VEHICLE_AGE_MS,
  evaluateHazardRelevance,
  type HazardRecord,
} from "@kohra/core";
import { buildWsCallbackEndpoint, type WsPublisher } from "./publisher.js";
import type { ConvoyRepository } from "./repository.js";
import {
  ConvoyValidationError,
  logConvoyEvent,
  parseWsJsonObject,
  validateHazardPayload,
  type WebSocketEvent,
  type WsResponse,
} from "./validation.js";

export interface HazardWsDeps {
  repo: ConvoyRepository;
  publisher: WsPublisher;
  now: () => number;
  makeId?: () => string;
}

export function createOnHazardHandler(deps: HazardWsDeps) {
  const makeId = deps.makeId ?? randomUUID;

  return async (event: WebSocketEvent): Promise<WsResponse> => {
    const startMs = deps.now();
    const { connectionId, domainName, stage } = event.requestContext;
    const endpoint = buildWsCallbackEndpoint(domainName, stage);

    try {
      const obj = parseWsJsonObject(event);
      const msg = validateHazardPayload(obj);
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

      const vehicles = await deps.repo.listVehicles(hazard, 2000);
      const pushTargets = vehicles.filter((v) => {
        if (v.source !== hazard.source || v.expiresAt <= nowEpochS) return false;
        if (startMs - v.tsMs > CONVOY_MAX_VEHICLE_AGE_MS) return false;
        return evaluateHazardRelevance(v, hazard).relevant;
      });

      let pushedCount = 0;
      let staleDeletedCount = 0;

      const results = await Promise.all(
        pushTargets.map(async (v) => {
          const relevance = evaluateHazardRelevance(v, hazard);
          const result = await deps.publisher.post(endpoint, v.connectionId, {
            action: "hazard_alert",
            hazard,
            distanceM: Math.round(relevance.distanceM),
            etaS: relevance.etaS === null ? null : Math.round(relevance.etaS),
            reason: relevance.reason,
          });
          if (result === "gone") {
            await deps.repo.deleteConnection(v.connectionId);
            await deps.repo.deleteVehicle(v.vehicleId);
          }
          return result;
        }),
      );

      for (const r of results) {
        if (r === "sent") pushedCount++;
        else staleDeletedCount++;
      }

      // Confirm creation back to sender (if sender wasn't already pushed above).
      if (!pushTargets.some((v) => v.connectionId === connectionId)) {
        const ackResult = await deps.publisher.post(endpoint, connectionId, {
          action: "hazard_ack",
          hazard,
        });
        if (ackResult === "gone") {
          await deps.repo.deleteConnection(connectionId);
          staleDeletedCount++;
        }
      }

      logConvoyEvent({
        handler: "convoy-hazard",
        ok: true,
        type: hazard.type,
        source: hazard.source,
        pushedCount,
        staleDeletedCount,
        durationMs: deps.now() - startMs,
      });

      return { statusCode: 200 };
    } catch (error) {
      if (error instanceof ConvoyValidationError) {
        try {
          await deps.publisher.post(endpoint, connectionId, {
            action: "error",
            code: error.code,
            message: error.message,
          });
        } catch {
          // Ignore publish error for invalid messages.
        }
        logConvoyEvent({
          handler: "convoy-hazard",
          ok: false,
          errorCode: error.code,
          durationMs: deps.now() - startMs,
        });
        return { statusCode: 400 };
      }

      logConvoyEvent({
        handler: "convoy-hazard",
        ok: false,
        errorName: error instanceof Error ? error.name : "UnknownError",
        durationMs: deps.now() - startMs,
      });
      return { statusCode: 500 };
    }
  };
}
