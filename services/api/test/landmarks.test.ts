import { describe, expect, it } from "vitest";
import { LANDMARKS_ATTRIBUTION, type LandmarksResponse } from "@kohra/core";
import { createListLandmarksHandler } from "../src/lib/list-landmarks.js";
import { PATNA_LANDMARKS } from "../src/lib/landmarks.js";
import { parseResponseBody } from "./helpers.js";

describe("GET /v1/landmarks handler", () => {
  const handler = createListLandmarksHandler();

  it("returns the committed Patna landmarks with attribution and cache headers", async () => {
    const response = await handler();
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.headers["cache-control"]).toContain("max-age=3600");

    const payload = parseResponseBody<LandmarksResponse>(response);
    expect(payload.count).toBe(PATNA_LANDMARKS.length);
    expect(payload.count).toBeGreaterThanOrEqual(150);
    expect(payload.landmarks).toHaveLength(payload.count);
    expect(payload.attribution).toBe(LANDMARKS_ATTRIBUTION);
    expect(payload.attribution).toContain("OpenStreetMap");
    expect(payload.city.id).toBe("patna");
    expect(payload.city.name).toBe("Patna");
    expect(payload.city.timezone).toBe("Asia/Kolkata");

    const ids = new Set(payload.landmarks.map((landmark) => landmark.id));
    expect(ids.size).toBe(payload.count);
    for (const landmark of payload.landmarks) {
      expect(landmark.name.trim().length).toBeGreaterThan(0);
    }
  });

  it("supports an injected landmark list", async () => {
    const injected = PATNA_LANDMARKS.slice(0, 2);
    const smallHandler = createListLandmarksHandler(injected);
    const payload = parseResponseBody<LandmarksResponse>(await smallHandler());
    expect(payload.count).toBe(2);
    expect(payload.landmarks.map((landmark) => landmark.id)).toEqual(
      injected.map((landmark) => landmark.id),
    );
  });
});
