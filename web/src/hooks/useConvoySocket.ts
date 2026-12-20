/**
 * Managed WebSocket hook for Convoy Guard:
 * - Auto-reconnect with exponential backoff (1s -> 8s max)
 * - Heartbeat ping every 20 s to track round-trip latency
 * - Battery-friendly pause when document is hidden
 * - Screen Wake Lock while radar is active (when supported)
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ConvoyBrakeAlertMessage,
  ConvoyConnectionState,
  ConvoyHazardAlertMessage,
  ConvoyStateMessage,
} from "../lib/convoy-types.js";

export interface UseConvoySocketOptions {
  wsUrl: string | null;
  enabled: boolean;
  online: boolean;
  onState: (msg: ConvoyStateMessage) => void;
  onBrakeAlert: (msg: ConvoyBrakeAlertMessage) => void;
  onHazardAlert: (msg: ConvoyHazardAlertMessage) => void;
  onError?: (code: string, message: string) => void;
}

export interface ConvoySocketApi {
  connectionState: ConvoyConnectionState;
  latencyMs: number | null;
  lastMessageAtMs: number | null;
  lastMessagePreview: string;
  pageVisible: boolean;
  sendJson: (payload: Record<string, unknown>) => boolean;
}

export function useConvoySocket(opts: UseConvoySocketOptions): ConvoySocketApi {
  const { wsUrl, enabled, online } = opts;
  const [connectionState, setConnectionState] = useState<ConvoyConnectionState>("idle");
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [lastMessageAtMs, setLastMessageAtMs] = useState<number | null>(null);
  const [lastMessagePreview, setLastMessagePreview] = useState("");
  const [pageVisible, setPageVisible] = useState(
    () => typeof document === "undefined" || document.visibilityState === "visible",
  );

  const wsRef = useRef<WebSocket | null>(null);
  const lastPosSentAtRef = useRef<number | null>(null);
  const handlersRef = useRef(opts);
  handlersRef.current = opts;

  // Track tab visibility so position streaming pauses in the background.
  useEffect(() => {
    const onVis = () => setPageVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Request Screen Wake Lock while Convoy radar is active and visible.
  useEffect(() => {
    if (!enabled || !pageVisible) return;
    let sentinel: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    if (nav.wakeLock) {
      nav.wakeLock
        .request("screen")
        .then((s) => {
          if (cancelled) s.release().catch(() => {});
          else sentinel = s;
        })
        .catch(() => {
          // Wake Lock may be denied by battery saver or browser policy.
        });
    }
    return () => {
      cancelled = true;
      sentinel?.release().catch(() => {});
    };
  }, [enabled, pageVisible]);

  // Connect + reconnect + heartbeat loop.
  useEffect(() => {
    if (!enabled || !wsUrl) {
      setConnectionState("idle");
      return;
    }
    if (!online) {
      setConnectionState("offline");
      return;
    }

    let closedByEffect = false;
    let attempt = 0;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;

    const cleanupTimers = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const connect = () => {
      if (closedByEffect) return;
      setConnectionState(attempt === 0 ? "connecting" : "reconnecting");
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.addEventListener("open", () => {
        if (closedByEffect) {
          ws.close();
          return;
        }
        attempt = 0;
        setConnectionState("connected");
        // Immediate ping to warm latency estimate.
        ws.send(JSON.stringify({ action: "ping", ts: Date.now() }));
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN && document.visibilityState === "visible") {
            ws.send(JSON.stringify({ action: "ping", ts: Date.now() }));
          }
        }, 20_000);
      });

      ws.addEventListener("message", (evt) => {
        const now = Date.now();
        const raw = String(evt.data);
        setLastMessageAtMs(now);
        setLastMessagePreview(raw.length > 180 ? `${raw.slice(0, 180)}…` : raw);
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return;
        }
        const action = String(msg.action ?? "");
        if (action === "pong") {
          const clientTs = Number(msg.clientTs);
          if (Number.isFinite(clientTs)) {
            setLatencyMs(Math.max(0, now - clientTs));
          }
        } else if (action === "state") {
          if (lastPosSentAtRef.current !== null) {
            setLatencyMs(Math.max(0, now - lastPosSentAtRef.current));
            lastPosSentAtRef.current = null;
          }
          handlersRef.current.onState(msg as unknown as ConvoyStateMessage);
        } else if (action === "brake_alert") {
          handlersRef.current.onBrakeAlert(msg as unknown as ConvoyBrakeAlertMessage);
        } else if (action === "hazard_alert") {
          handlersRef.current.onHazardAlert(msg as unknown as ConvoyHazardAlertMessage);
        } else if (action === "error") {
          handlersRef.current.onError?.(
            String(msg.code ?? "ERROR"),
            String(msg.message ?? "Server error"),
          );
        }
      });

      ws.addEventListener("close", () => {
        cleanupTimers();
        if (wsRef.current === ws) wsRef.current = null;
        if (closedByEffect) return;
        attempt += 1;
        setConnectionState("reconnecting");
        const delayMs = Math.min(8000, 1000 * 2 ** (attempt - 1));
        reconnectTimer = window.setTimeout(connect, delayMs);
      });

      ws.addEventListener("error", () => {
        // Close handler triggers reconnect.
      });
    };

    connect();

    return () => {
      closedByEffect = true;
      cleanupTimers();
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close();
    };
  }, [wsUrl, enabled, online]);

  const sendJson = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    if (payload.action === "pos") {
      lastPosSentAtRef.current = Date.now();
    }
    ws.send(JSON.stringify(payload));
    return true;
  }, []);

  return {
    connectionState,
    latencyMs,
    lastMessageAtMs,
    lastMessagePreview,
    pageVisible,
    sendJson,
  };
}
