/** WebSocket $connect handler: records connectionId with 2 h TTL. */

import { CONVOY_CONNECTION_TTL_SECONDS } from "@kohra/core";
import type { ConvoyRepository } from "./repository.js";
import { logConvoyEvent, type WebSocketEvent, type WsResponse } from "./validation.js";

export interface ConnectDeps {
  repo: ConvoyRepository;
  now: () => number;
}

export function createConnectHandler(deps: ConnectDeps) {
  return async (event: WebSocketEvent): Promise<WsResponse> => {
    const startMs = deps.now();
    const connectionId = event.requestContext?.connectionId;
    if (typeof connectionId !== "string" || connectionId.length === 0) {
      return { statusCode: 400, body: "Missing connectionId" };
    }

    try {
      const expiresAt = Math.floor(startMs / 1000) + CONVOY_CONNECTION_TTL_SECONDS;
      await deps.repo.putConnection({
        connectionId,
        vehicleId: null,
        connectedAtMs: startMs,
        rateWindowStartMs: startMs,
        rateCount: 0,
        expiresAt,
      });
      logConvoyEvent({
        handler: "convoy-connect",
        ok: true,
        durationMs: deps.now() - startMs,
      });
      return { statusCode: 200 };
    } catch (error) {
      logConvoyEvent({
        handler: "convoy-connect",
        ok: false,
        durationMs: deps.now() - startMs,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return { statusCode: 500 };
    }
  };
}
