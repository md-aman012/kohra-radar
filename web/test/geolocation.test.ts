import { describe, expect, it } from "vitest";
import {
  GEOLOCATION_MAX_AGE_MS,
  GEOLOCATION_TIMEOUT_MS,
  GeolocationFailure,
  requestCurrentPosition,
  type GeoFix,
} from "../src/lib/geolocation.js";

function fakeGeo(getCurrentPosition: Geolocation["getCurrentPosition"]): Geolocation {
  return { getCurrentPosition } as unknown as Geolocation;
}

function position(lat: number, lon: number, accuracy: number): GeolocationPosition {
  return {
    coords: {
      latitude: lat,
      longitude: lon,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON: () => ({}),
    },
    timestamp: Date.now(),
    toJSON: () => ({}),
  };
}

function geoError(code: number): GeolocationPositionError {
  return { code, message: "test error", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
}

describe("requestCurrentPosition", () => {
  it("resolves a fix and asks for a fresh, accurate reading", async () => {
    let options: PositionOptions | undefined;
    const geo = fakeGeo((success, _error, opts) => {
      options = opts;
      success(position(25.6123, 85.1456, 12.4));
    });

    await expect(requestCurrentPosition(geo)).resolves.toEqual({
      lat: 25.6123,
      lon: 85.1456,
      accuracyM: 12,
    });
    expect(options).toEqual({
      enableHighAccuracy: true,
      timeout: GEOLOCATION_TIMEOUT_MS,
      maximumAge: GEOLOCATION_MAX_AGE_MS,
    });
  });

  it("rounds accuracy and clamps negative or missing accuracy to zero", async () => {
    const rounded = fakeGeo((success) => success(position(25.6, 85.1, 37.6)));
    await expect(requestCurrentPosition(rounded)).resolves.toMatchObject({ accuracyM: 38 });

    const invalid = fakeGeo((success) => success(position(25.6, 85.1, Number.NaN)));
    await expect(requestCurrentPosition(invalid)).resolves.toMatchObject({ accuracyM: 0 });

    const negative = fakeGeo((success) => success(position(25.6, 85.1, -4)));
    await expect(requestCurrentPosition(negative)).resolves.toMatchObject({ accuracyM: 0 });
  });

  it.each([
    [1, "denied"],
    [2, "unavailable"],
    [3, "timeout"],
    [99, "unavailable"],
  ] as const)("maps geolocation error code %i to %s", async (code, reason) => {
    const geo = fakeGeo((_success, error) => error?.(geoError(code)));
    const failure = await requestCurrentPosition(geo).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GeolocationFailure);
    expect((failure as GeolocationFailure).reason).toBe(reason);
  });

  it("reports unsupported when the browser has no geolocation API", async () => {
    for (const geo of [undefined, null, {} as Geolocation]) {
      const failure = await requestCurrentPosition(geo).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(GeolocationFailure);
      expect((failure as GeolocationFailure).reason).toBe("unsupported");
    }
  });

  it("treats a synchronous throw as unavailable", async () => {
    const geo = fakeGeo(() => {
      throw new Error("permission prompt crashed");
    });
    const failure = await requestCurrentPosition(geo).catch((error: unknown) => error);
    expect((failure as GeolocationFailure).reason).toBe("unavailable");
  });

  it("rejects non-finite coordinates as unavailable", async () => {
    const geo = fakeGeo((success) => success(position(Number.NaN, 85.1, 10)));
    const failure = await requestCurrentPosition(geo).catch((error: unknown) => error);
    expect((failure as GeolocationFailure).reason).toBe("unavailable");
  });

  it("resolves as a GeoFix shape", async () => {
    const geo = fakeGeo((success) => success(position(25.6, 85.1, 5)));
    const fix: GeoFix = await requestCurrentPosition(geo);
    expect(Object.keys(fix).sort()).toEqual(["accuracyM", "lat", "lon"]);
  });
});
