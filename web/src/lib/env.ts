/**
 * Web build configuration from Vite env vars.
 *
 * VITE_API_URL       Base URL of the API Gateway HTTP API (trailing slash optional).
 * VITE_MAP_STYLE_URL Amazon Location style URL including the API key.
 *
 * The public MapLibre demo style is used ONLY as a local-dev fallback when
 * VITE_MAP_STYLE_URL is unset. Production builds render on a plain background
 * with a visible notice until Amazon Location is configured.
 */

export const MAPLIBRE_DEMO_STYLE_URL = "https://demotiles.maplibre.org/style.json";

export interface WebConfig {
  apiUrl: string | null;
  convoyWsUrl: string | null;
  mapStyleUrl: string | null;
  mapStyleIsDevFallback: boolean;
}

export interface WebEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_CONVOY_WS_URL?: string;
  readonly VITE_MAP_STYLE_URL?: string;
  readonly DEV?: boolean;
}

export function normalizeApiUrl(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  return value.replace(/\/+$/, "") || null;
}

export function normalizeWsUrl(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (!value.startsWith("wss://") && !value.startsWith("ws://")) return null;
  return value.replace(/\/+$/, "") || null;
}

export function resolveMapStyle(
  raw: string | null | undefined,
  isDev: boolean,
): { url: string | null; isDevFallback: boolean } {
  const configured = raw?.trim();
  if (configured) return { url: configured, isDevFallback: false };
  if (isDev) return { url: MAPLIBRE_DEMO_STYLE_URL, isDevFallback: true };
  return { url: null, isDevFallback: false };
}

export function readWebConfig(env: WebEnv = import.meta.env): WebConfig {
  const style = resolveMapStyle(env.VITE_MAP_STYLE_URL, env.DEV === true);
  return {
    apiUrl: normalizeApiUrl(env.VITE_API_URL),
    convoyWsUrl: normalizeWsUrl(env.VITE_CONVOY_WS_URL),
    mapStyleUrl: style.url,
    mapStyleIsDevFallback: style.isDevFallback,
  };
}
