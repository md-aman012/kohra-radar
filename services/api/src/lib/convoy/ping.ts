/** WebSocket `ping` handler: replies with pong timestamp via PostToConnection. */

import { buildWsCallbackEndpoint, type WsPublisher } from "./publisher.js";
import {
  logConvoyEvent,
  parseWsJsonObject,
  validatePingPayload,
  type WebSocketEvent,
  type WsResponse,
} from "./validation.js";

export interface PingDeps {
  publisher: WsPublisher;
  now: () => number;
}

export function createPingHandler(deps: PingDeps) {
  return async (event: WebSocketEvent): Promise<WsResponse> => {
    const startMs = deps.now();
    const { connectionId, domainName, stage } = event.requestContext;
    const endpoint = buildWsCallbackEndpoint(domainName, stage);

    try {
      const obj = event.body ? parseWsJsonObject(event) : { action: "ping" };
      const msg = validatePingPayload(obj);
      const reply = {
        action: "pong",
        ts: deps.now(),
        ...(msg.clientTs !== undefined ? { clientTs: msg.clientTs } : {}),
      };
      await deps.publisher.post(endpoint, connectionId, reply);
      logConvoyEvent({
        handler: "convoy-ping",
        ok: true,
        durationMs: deps.now() - startMs,
      });
      return { statusCode: 200 };
    } catch (error) {
      logConvoyEvent({
        handler: "convoy-ping",
        ok: false,
        durationMs: deps.now() - startMs,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return { statusCode: 400 };
    }
  };
}
