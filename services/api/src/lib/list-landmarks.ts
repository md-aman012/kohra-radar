/** GET /v1/landmarks: static landmark list for the one-tap ladder. */

import { LANDMARKS_ATTRIBUTION, type Landmark, type LandmarksResponse } from "@kohra/core";
import { CITY_SUMMARY } from "./city.js";
import { JSON_HEADERS, type ApiResponse, type HttpApiEvent } from "./http.js";
import { PATNA_LANDMARKS } from "./landmarks.js";

export function createListLandmarksHandler(landmarks: readonly Landmark[] = PATNA_LANDMARKS) {
  const payload: LandmarksResponse = {
    city: CITY_SUMMARY,
    count: landmarks.length,
    attribution: LANDMARKS_ATTRIBUTION,
    landmarks: [...landmarks],
  };
  const body = JSON.stringify(payload);

  return async (_event?: HttpApiEvent): Promise<ApiResponse> => ({
    statusCode: 200,
    headers: { ...JSON_HEADERS, "cache-control": "public, max-age=3600" },
    body,
  });
}
