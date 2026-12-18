/** Load the static Patna landmark list once, with retry support for the report flow. */

import { useCallback, useEffect, useRef, useState } from "react";
import type { Landmark } from "@kohra/core";
import { ApiClientError, fetchLandmarks, isAbortError, toApiClientError } from "../lib/api.js";

export type LandmarksStatus = "idle" | "loading" | "ready" | "error";

export interface LandmarksState {
  landmarks: Landmark[] | null;
  status: LandmarksStatus;
  error: ApiClientError | null;
  reload: () => void;
}

export function useLandmarks(apiUrl: string | null, online: boolean): LandmarksState {
  const [landmarks, setLandmarks] = useState<Landmark[] | null>(null);
  const [status, setStatus] = useState<LandmarksStatus>("idle");
  const [error, setError] = useState<ApiClientError | null>(null);
  const [nonce, setNonce] = useState(0);
  const landmarksRef = useRef<Landmark[] | null>(null);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    if (apiUrl === null) return;

    if (!online) {
      if (landmarksRef.current === null) {
        setStatus("error");
        setError(new ApiClientError("OFFLINE", "You are offline"));
      }
      return;
    }

    if (landmarksRef.current !== null) {
      setStatus("ready");
      return;
    }

    const controller = new AbortController();
    let disposed = false;
    setStatus("loading");
    setError(null);

    fetchLandmarks(apiUrl, { signal: controller.signal })
      .then((response) => {
        if (disposed) return;
        landmarksRef.current = response.landmarks;
        setLandmarks(response.landmarks);
        setStatus("ready");
      })
      .catch((cause: unknown) => {
        if (disposed || isAbortError(cause)) return;
        setStatus("error");
        setError(toApiClientError(cause));
      });

    return () => {
      disposed = true;
      controller.abort();
    };
  }, [apiUrl, online, nonce]);

  return { landmarks, status, error, reload };
}
