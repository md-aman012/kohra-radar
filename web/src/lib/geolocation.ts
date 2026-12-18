/** Promise wrapper around the browser geolocation API with explicit failure reasons. */

export type GeoFailure = "unsupported" | "denied" | "unavailable" | "timeout";

export class GeolocationFailure extends Error {
  readonly reason: GeoFailure;

  constructor(reason: GeoFailure) {
    super(reason);
    this.name = "GeolocationFailure";
    this.reason = reason;
  }
}

export interface GeoFix {
  lat: number;
  lon: number;
  accuracyM: number;
}

export const GEOLOCATION_TIMEOUT_MS = 12_000;
export const GEOLOCATION_MAX_AGE_MS = 60_000;

function failureReasonForCode(code: number): GeoFailure {
  if (code === 1) return "denied";
  if (code === 3) return "timeout";
  return "unavailable";
}

/**
 * Ask for one high-accuracy position fix. Never throws anything except GeolocationFailure.
 * Browsers do not expose a timeout for the permission prompt itself; the page stays in
 * the locating state until the user answers, cancels the flow, or the browser times out.
 */
export function requestCurrentPosition(
  geo: Geolocation | null | undefined = typeof navigator === "undefined"
    ? undefined
    : navigator.geolocation,
): Promise<GeoFix> {
  if (geo === undefined || geo === null || typeof geo.getCurrentPosition !== "function") {
    return Promise.reject(new GeolocationFailure("unsupported"));
  }

  return new Promise<GeoFix>((resolve, reject) => {
    try {
      geo.getCurrentPosition(
        (position) => {
          const lat = position.coords.latitude;
          const lon = position.coords.longitude;
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
            reject(new GeolocationFailure("unavailable"));
            return;
          }
          const accuracy = position.coords.accuracy;
          resolve({
            lat,
            lon,
            accuracyM: Number.isFinite(accuracy) ? Math.max(0, Math.round(accuracy)) : 0,
          });
        },
        (error) => reject(new GeolocationFailure(failureReasonForCode(error.code))),
        {
          enableHighAccuracy: true,
          timeout: GEOLOCATION_TIMEOUT_MS,
          maximumAge: GEOLOCATION_MAX_AGE_MS,
        },
      );
    } catch {
      reject(new GeolocationFailure("unavailable"));
    }
  });
}
