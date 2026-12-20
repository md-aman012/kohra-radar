/**
 * WebSocket `pos` handler:
 * 1. Validate message & enforce 2 msg/s per-connection rate limit.
 * 2. Upsert sender vehicle position (TTL 60 s, 5-decimal coords) and run brake detector.
 * 3. Query active vehicles in region, compute neighbours + fog-aware risks for sender.
 * 4. Reply to sender with { action: "state", neighbours, risks, fogCell, brakeDetected, serverTs }.
 * 5. If sudden brake event detected, persist event (TTL 2 h) and push brake_alert to
 *    vehicles behind within 400 m on a similar heading (delete stale 410 connections).
 */

import { randomUUID } from "node:crypto";
import {
  assessCollisionRisk,
  computeRelativeState,
  CONVOY_BRAKE_ALERT_RADIUS_M,
  CONVOY_CONNECTION_TTL_SECONDS,
  CONVOY_EVENT_TTL_SECONDS,
  CONVOY_MAX_POS_RATE_PER_SEC,
  CONVOY_MAX_VEHICLE_AGE_MS,
  CONVOY_POSITION_TTL_SECONDS,
  createBrakeDetectorState,
  SAME_DIRECTION_MAX_HEADING_DIFF_DEG,
  SAME_ROAD_MAX_CROSS_TRACK_M,
  updateBrakeDetector,
  type RiskAssessment,
  type RelativeState,
} from "@kohra/core";
import type { ConvoyFogCache } from "./fog-cache.js";
import { buildWsCallbackEndpoint, type WsPublisher } from "./publisher.js";
import type { ConvoyRepository, StoredVehicle } from "./repository.js";
import {
  ConvoyValidationError,
  logConvoyEvent,
  parseWsJsonObject,
  validatePosPayload,
  type WebSocketEvent,
  type WsResponse,
} from "./validation.js";

export interface PositionDeps {
  repo: ConvoyRepository;
  fogCache: ConvoyFogCache;
  publisher: WsPublisher;
  now: () => number;
  makeId?: () => string;
}

export interface NeighbourPayload {
  vehicleId: string;
  lat: number;
  lon: number;
  speedMs: number;
  headingDeg: number;
  accuracyM: number;
  ageMs: number;
  source: "LIVE" | "SIM";
  relative: {
    eastM: number;
    northM: number;
    distanceM: number;
    alongTrackM: number;
    crossTrackM: number;
    headingDiffDeg: number;
    closingSpeedMs: number;
    relation: RelativeState["relation"];
  };
  risk: RiskAssessment;
}

function round(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

function compactRelative(rel: RelativeState): NeighbourPayload["relative"] {
  return {
    eastM: round(rel.eastM, 1),
    northM: round(rel.northM, 1),
    distanceM: round(rel.distanceM, 1),
    alongTrackM: round(rel.alongTrackM, 1),
    crossTrackM: round(rel.crossTrackM, 1),
    headingDiffDeg: round(rel.headingDiffDeg, 1),
    closingSpeedMs: round(rel.closingSpeedMs, 2),
    relation: rel.relation,
  };
}

function compactRisk(risk: RiskAssessment): RiskAssessment {
  return {
    ...risk,
    ttcS: risk.ttcS === null ? null : round(risk.ttcS, 2),
    gapM: risk.gapM === null ? null : round(risk.gapM, 1),
    closingSpeedMs: round(risk.closingSpeedMs, 2),
    stoppingDistanceM: round(risk.stoppingDistanceM, 1),
    fogFactor: round(risk.fogFactor, 3),
  };
}

async function sendOrCleanup(
  deps: PositionDeps,
  endpoint: string,
  targetConnectionId: string,
  targetVehicleId: string | null,
  payload: unknown,
): Promise<"sent" | "gone"> {
  const result = await deps.publisher.post(endpoint, targetConnectionId, payload);
  if (result === "gone") {
    await deps.repo.deleteConnection(targetConnectionId);
    if (targetVehicleId !== null) {
      await deps.repo.deleteVehicle(targetVehicleId);
    }
  }
  return result;
}

export function createOnPositionHandler(deps: PositionDeps) {
  const makeId = deps.makeId ?? randomUUID;

  return async (event: WebSocketEvent): Promise<WsResponse> => {
    const startMs = deps.now();
    const { connectionId, domainName, stage } = event.requestContext;
    const endpoint = buildWsCallbackEndpoint(domainName, stage);

    try {
      const obj = parseWsJsonObject(event);
      const msg = validatePosPayload(obj, startMs);
      const nowEpochS = Math.floor(startMs / 1000);

      // Per-connection rate limit: <= 2 msg/s.
      const conn = await deps.repo.getConnection(connectionId);
      const sameWindow = conn !== null && startMs - conn.rateWindowStartMs < 1000;
      const windowStartMs = sameWindow ? conn.rateWindowStartMs : startMs;
      const nextCount = sameWindow ? conn.rateCount + 1 : 1;

      if (nextCount > CONVOY_MAX_POS_RATE_PER_SEC) {
        await sendOrCleanup(deps, endpoint, connectionId, conn?.vehicleId ?? null, {
          action: "error",
          code: "RATE_LIMITED",
          message: "Position updates are limited to 2 per second",
        });
        logConvoyEvent({
          handler: "convoy-pos",
          ok: false,
          errorCode: "RATE_LIMITED",
          durationMs: deps.now() - startMs,
        });
        return { statusCode: 429 };
      }

      // Fetch previous vehicle state (for brake detection), region list, and fog cell in parallel.
      const [prevVehicle, allVehicles, fogCell] = await Promise.all([
        deps.repo.getVehicle(msg.vehicleId),
        deps.repo.listVehicles({ lat: msg.lat, lon: msg.lon }, Math.max(msg.radiusM, CONVOY_BRAKE_ALERT_RADIUS_M)),
        deps.fogCache.getFogForPosition({ lat: msg.lat, lon: msg.lon }, msg.source, startMs),
      ]);

      const brakeInputState = prevVehicle?.brakeState ?? createBrakeDetectorState();
      const brakeResult = updateBrakeDetector(brakeInputState, msg.vehicleId, {
        tsMs: msg.tsMs,
        speedMs: msg.speedMs,
        accuracyM: msg.accuracyM,
      });

      const storedSender: StoredVehicle = {
        vehicleId: msg.vehicleId,
        lat: msg.lat,
        lon: msg.lon,
        speedMs: msg.speedMs,
        headingDeg: msg.headingDeg,
        accuracyM: msg.accuracyM,
        tsMs: msg.tsMs,
        source: msg.source,
        connectionId,
        expiresAt: nowEpochS + CONVOY_POSITION_TTL_SECONDS,
        brakeState: brakeResult.state,
      };

      await Promise.all([
        deps.repo.putVehicle(storedSender),
        deps.repo.updateConnectionRate({
          connectionId,
          vehicleId: msg.vehicleId,
          rateWindowStartMs: windowStartMs,
          rateCount: nextCount,
          expiresAt: nowEpochS + CONVOY_CONNECTION_TTL_SECONDS,
        }),
      ]);

      const neighbours: NeighbourPayload[] = [];
      const risks: Array<{
        vehicleId: string;
        level: RiskAssessment["level"];
        ttcS: number | null;
        gapM: number | null;
        reasons: string[];
      }> = [];
      const brakeTargets: StoredVehicle[] = [];
      let hasCriticalNearMiss = false;

      for (const other of allVehicles) {
        if (other.vehicleId === msg.vehicleId || other.source !== msg.source) continue;
        if (other.expiresAt <= nowEpochS) continue;
        if (startMs - other.tsMs > CONVOY_MAX_VEHICLE_AGE_MS) continue;

        const rel = computeRelativeState(storedSender, other);

        if (rel.distanceM <= msg.radiusM) {
          const risk = compactRisk(assessCollisionRisk(storedSender, rel, fogCell));
          neighbours.push({
            vehicleId: other.vehicleId,
            lat: other.lat,
            lon: other.lon,
            speedMs: round(other.speedMs, 2),
            headingDeg: round(other.headingDeg, 1),
            accuracyM: round(other.accuracyM, 1),
            ageMs: Math.max(0, startMs - other.tsMs),
            source: other.source,
            relative: compactRelative(rel),
            risk,
          });
          if (risk.level !== "none") {
            risks.push({
              vehicleId: other.vehicleId,
              level: risk.level,
              ttcS: risk.ttcS,
              gapM: risk.gapM,
              reasons: risk.reasons,
            });
            if (risk.level === "critical") hasCriticalNearMiss = true;
          }
        }

        // Potential recipients for sudden-braking push: behind sender within 400 m, similar heading.
        if (
          brakeResult.event !== null &&
          other.connectionId !== connectionId &&
          rel.distanceM <= CONVOY_BRAKE_ALERT_RADIUS_M &&
          rel.alongTrackM < 0 &&
          Math.abs(rel.crossTrackM) < SAME_ROAD_MAX_CROSS_TRACK_M &&
          rel.absHeadingDiffDeg < SAME_DIRECTION_MAX_HEADING_DIFF_DEG
        ) {
          brakeTargets.push(other);
        }
      }

      // Send state reply to sender.
      await sendOrCleanup(deps, endpoint, connectionId, msg.vehicleId, {
        action: "state",
        serverTs: startMs,
        vehicleId: msg.vehicleId,
        neighbours,
        risks,
        fogCell,
        brakeDetected: brakeResult.event !== null,
      });

      let pushedCount = 0;
      let staleDeletedCount = 0;

      if (brakeResult.event !== null) {
        const eventId = makeId();
        await deps.repo.putEvent({
          id: eventId,
          kind: "brake",
          vehicleId: msg.vehicleId,
          lat: msg.lat,
          lon: msg.lon,
          source: msg.source,
          tsMs: startMs,
          detail: {
            decelMps2: round(brakeResult.event.decelMps2, 2),
            speedBeforeMs: round(brakeResult.event.speedBeforeMs, 2),
            speedAfterMs: round(brakeResult.event.speedAfterMs, 2),
            dropFraction: round(brakeResult.event.dropFraction, 3),
            trigger: brakeResult.event.trigger,
          },
          expiresAt: nowEpochS + CONVOY_EVENT_TTL_SECONDS,
        });

        const alertResults = await Promise.all(
          brakeTargets.map(async (target) => {
            const relToBraker = computeRelativeState(target, storedSender);
            return sendOrCleanup(deps, endpoint, target.connectionId, target.vehicleId, {
              action: "brake_alert",
              eventId,
              ts: startMs,
              brakingVehicleId: msg.vehicleId,
              source: msg.source,
              distanceM: Math.round(relToBraker.distanceM),
              decelMps2: round(brakeResult.event!.decelMps2, 2),
              speedAfterMs: round(brakeResult.event!.speedAfterMs, 2),
            });
          }),
        );
        for (const r of alertResults) {
          if (r === "sent") pushedCount++;
          else staleDeletedCount++;
        }
      } else if (hasCriticalNearMiss) {
        await deps.repo.putEvent({
          id: makeId(),
          kind: "near_miss",
          vehicleId: msg.vehicleId,
          lat: msg.lat,
          lon: msg.lon,
          source: msg.source,
          tsMs: startMs,
          detail: {
            criticalCount: risks.filter((r) => r.level === "critical").length,
          },
          expiresAt: nowEpochS + CONVOY_EVENT_TTL_SECONDS,
        });
      }

      logConvoyEvent({
        handler: "convoy-pos",
        ok: true,
        source: msg.source,
        neighbourCount: neighbours.length,
        riskCount: risks.length,
        brakeDetected: brakeResult.event !== null,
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
          // Ignore publish errors on invalid messages.
        }
        logConvoyEvent({
          handler: "convoy-pos",
          ok: false,
          errorCode: error.code,
          durationMs: deps.now() - startMs,
        });
        return { statusCode: 400 };
      }

      logConvoyEvent({
        handler: "convoy-pos",
        ok: false,
        errorName: error instanceof Error ? error.name : "UnknownError",
        durationMs: deps.now() - startMs,
      });
      return { statusCode: 500 };
    }
  };
}
