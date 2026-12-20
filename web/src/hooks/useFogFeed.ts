/** Fetch and auto-refresh GET /v1/fog for the selected source (LIVE or SIM). */

import { useCallback, useEffect, useRef, useState } from "react";
import type { FogResponse, GeoTile, Source } from "@kohra/core";
import { ApiClientError, fetchFog, isAbortError, toApiClientError } from "../lib/api.js";

export type FogStatus = "loading" | "ready" | "error";

export interface FogFeed {
  source: Source;
  fog: FogResponse | null;
  status: FogStatus;
  error: ApiClientError | null;
  refreshing: boolean;
  refreshError: ApiClientError | null;
  refresh: () => void;
  switchSource: (source: Source) => void;
}

export function useFogFeed(apiUrl: string | null, online: boolean, tile: GeoTile, pollMs = 60_000): FogFeed {
  const [source, setSource] = useState<Source>("LIVE");
  const [fog, setFog] = useState<FogResponse | null>(null);
  const [status, setStatus] = useState<FogStatus>("loading");
  const [error, setError] = useState<ApiClientError | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<ApiClientError | null>(null);
  const [nonce, setNonce] = useState(0);
  const fogRef = useRef<FogResponse | null>(null);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);
  const switchSource = useCallback((next: Source) => {
    setSource((previous) => (previous === next ? previous : next));
  }, []);

  // Never let one source's cells be shown under the other source's label.
  useEffect(() => {
    fogRef.current = null;
    setFog(null);
    setStatus("loading");
    setError(null);
    setRefreshError(null);
    setRefreshing(false);
  }, [source, tile.id]);

  useEffect(() => {
    if (apiUrl === null) {
      fogRef.current = null;
      setFog(null);
      setStatus("error");
      setError(new ApiClientError("NOT_CONFIGURED", "VITE_API_URL is not configured"));
      setRefreshing(false);
      setRefreshError(null);
      return;
    }

    const current = fogRef.current;
    const hasCurrent = current !== null && current.source === source && current.city.id === tile.id;

    if (!online) {
      if (!hasCurrent) {
        setFog(null);
        setStatus("error");
        setError(new ApiClientError("OFFLINE", "You are offline"));
      }
      setRefreshing(false);
      return;
    }

    const controller = new AbortController();
    let disposed = false;
    if (hasCurrent) setRefreshing(true);
    else {
      setStatus("loading");
      setFog(null);
    }
    setError(null);
    setRefreshError(null);

    fetchFog(apiUrl, source, { signal: controller.signal, point: tile.center })
      .then((response) => {
        if (disposed) return;
        fogRef.current = response;
        setFog(response);
        setStatus("ready");
      })
      .catch((cause: unknown) => {
        if (disposed || isAbortError(cause)) return;
        const apiError = toApiClientError(cause);
        if (fogRef.current !== null && fogRef.current.source === source && fogRef.current.city.id === tile.id) {
          setRefreshError(apiError);
        } else {
          fogRef.current = null;
          setFog(null);
          setStatus("error");
          setError(apiError);
        }
      })
      .finally(() => {
        if (!disposed) setRefreshing(false);
      });

    return () => {
      disposed = true;
      controller.abort();
    };
  }, [apiUrl, online, source, tile, nonce]);

  useEffect(() => {
    if (apiUrl === null) return;
    const timer = window.setInterval(() => {
      if (online && document.visibilityState === "visible") {
        setNonce((value) => value + 1);
      }
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [apiUrl, online, pollMs]);

  return {
    source,
    fog,
    status,
    error,
    refreshing,
    refreshError,
    refresh,
    switchSource,
  };
}
