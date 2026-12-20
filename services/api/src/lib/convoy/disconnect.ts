/** WebSocket $disconnect handler: deletes connection and best-effort vehicle cleanup. */

import type { ConvoyRepository } from "./repository.js";
import { logConvoyEvent, type WebSocketEvent, type WsResponse } from "./validation.js";

export interface DisconnectDeps {
  repo: ConvoyRepository;
  now: () => number;
}

export function createDisconnectHandler(deps: DisconnectDeps) {
  return async (event: WebSocketEvent): Promise<WsResponse> => {
    const startMs = deps.now();
    const connectionId = event.requestContext?.connectionId;
    if (typeof connectionId !== "string" || connectionId.length === 0) {
      return { statusCode: 400 };
    }

    let vehicleRemoved = false;
    try {
      const existing = await deps.repo.getConnection(connectionId);
      await deps.repo.deleteConnection(connectionId);
      if (existing?.vehicleId) {
        await deps.repo.deleteVehicle(existing.vehicleId);
        vehicleRemoved = true;
      }
      logConvoyEvent({
        handler: "convoy-disconnect",
        ok: true,
        vehicleRemoved,
        durationMs: deps.now() - startMs,
      });
      return { statusCode: 200 };
    } catch (error) {
      logConvoyEvent({
        handler: "convoy-disconnect",
        ok: false,
        durationMs: deps.now() - startMs,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return { statusCode: 500 };
    }
  };
}
