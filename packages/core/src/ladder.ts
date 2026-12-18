/** Landmark ladder selection and turning a one-tap answer into a visibility interval. */

import {
  GENERIC_BANDS_M,
  LADDER_BANDS_M,
  LADDER_MIN_LANDMARKS,
  LANDMARK_MAX_DISTANCE_M,
} from "./config.js";
import { CoreValidationError } from "./errors.js";
import { haversineMeters } from "./geo.js";
import type {
  Landmark,
  LandmarkSelection,
  LadderItem,
  LadderResult,
  LatLon,
  RangeBand,
  ReportMode,
  VisibilityInterval,
} from "./types.js";

function isBetterCandidate(candidate: LadderItem, current: LadderItem): boolean {
  if (candidate.landmark.prominence !== current.landmark.prominence) {
    return candidate.landmark.prominence > current.landmark.prominence;
  }
  if (candidate.distanceM !== current.distanceM) {
    return candidate.distanceM < current.distanceM;
  }
  return candidate.landmark.id < current.landmark.id;
}

function isInBand(distanceM: number, band: RangeBand): boolean {
  return distanceM >= band.minM && (band.maxM === null || distanceM < band.maxM);
}

/**
 * Choose at most one landmark per ladder band (the most prominent one), sorted by
 * distance. Falls back to generic mode when fewer than LADDER_MIN_LANDMARKS are found.
 */
export function selectLandmarksForLadder(
  user: LatLon,
  landmarks: readonly Landmark[],
): LadderResult {
  const bestPerBand: Array<LadderItem | null> = LADDER_BANDS_M.map(() => null);

  for (const landmark of landmarks) {
    const distanceM = haversineMeters(user, landmark);
    const bandIndex = LADDER_BANDS_M.findIndex((band) => isInBand(distanceM, band));
    if (bandIndex === -1) continue;

    const candidate: LadderItem = { landmark, distanceM, bandIndex };
    const current = bestPerBand[bandIndex] ?? null;
    if (current === null || isBetterCandidate(candidate, current)) {
      bestPerBand[bandIndex] = candidate;
    }
  }

  // bestPerBand is indexed by ascending band, so items are already sorted by distance.
  const items = bestPerBand.filter((item): item is LadderItem => item !== null);
  const mode: ReportMode = items.length >= LADDER_MIN_LANDMARKS ? "landmark" : "generic";
  return { mode, items };
}

/** Map a generic fallback band index to its interval. */
export function intervalFromGenericBand(bandIndex: number): VisibilityInterval {
  const band = GENERIC_BANDS_M[bandIndex];
  if (band === undefined || !Number.isInteger(bandIndex)) {
    throw new CoreValidationError(
      "INVALID_GENERIC_BAND",
      `genericBand must be an integer in [0, ${GENERIC_BANDS_M.length - 1}]`,
    );
  }
  return { minM: band.minM, maxM: band.maxM };
}

/**
 * Turn a landmark-mode selection into the interval [a, b):
 *   a = distance to the farthest landmark the user says they can see (0 if none);
 *   b = distance to the nearest NOT-visible landmark farther than a (null/unbounded if
 *       all ladder landmarks are visible or no nearby landmark is farther).
 *
 * "Nearby" landmarks are those within LANDMARK_MAX_DISTANCE_M of the reporter.
 * - noneVisible: a = 0, b = nearest nearby landmark.
 * - allVisible: a = farthest ladder landmark, b = unbounded.
 * - visibleLandmarkId: a = its distance; b = explicit notVisibleLandmarkId if given,
 *   otherwise the nearest nearby landmark farther than a.
 */
export function computeLandmarkInterval(
  user: LatLon,
  landmarks: readonly Landmark[],
  selection: LandmarkSelection,
): VisibilityInterval {
  const stateCount = [
    selection.allVisible,
    selection.noneVisible,
    selection.visibleLandmarkId !== null,
  ].filter(Boolean).length;
  if (stateCount !== 1) {
    throw new CoreValidationError(
      "INVALID_SELECTION",
      "Choose exactly one of allVisible, noneVisible, or visibleLandmarkId",
    );
  }
  if (selection.allVisible && selection.notVisibleLandmarkId !== null) {
    throw new CoreValidationError(
      "INVALID_SELECTION",
      "notVisibleLandmarkId conflicts with allVisible",
    );
  }

  const distances = new Map<string, number>();
  const byId = new Map<string, Landmark>();
  for (const landmark of landmarks) {
    byId.set(landmark.id, landmark);
    distances.set(landmark.id, haversineMeters(user, landmark));
  }

  const resolveNearby = (id: string): { landmark: Landmark; distanceM: number } => {
    const landmark = byId.get(id);
    if (landmark === undefined) {
      throw new CoreValidationError("UNKNOWN_LANDMARK", `Unknown landmark: ${id}`);
    }
    const distanceM = distances.get(id) as number;
    if (distanceM > LANDMARK_MAX_DISTANCE_M) {
      throw new CoreValidationError(
        "LANDMARK_OUT_OF_RANGE",
        `Landmark ${id} is ${Math.round(distanceM)} m away (max ${LANDMARK_MAX_DISTANCE_M} m)`,
      );
    }
    return { landmark, distanceM };
  };

  let minM: number;
  if (selection.noneVisible) {
    minM = 0;
  } else if (selection.allVisible) {
    const ladder = selectLandmarksForLadder(user, landmarks);
    const farthest = ladder.items[ladder.items.length - 1];
    if (farthest === undefined) {
      throw new CoreValidationError(
        "INVALID_SELECTION",
        "allVisible requires at least one ladder landmark nearby",
      );
    }
    minM = farthest.distanceM;
  } else {
    minM = resolveNearby(selection.visibleLandmarkId as string).distanceM;
  }

  if (selection.allVisible) {
    return { minM, maxM: null };
  }

  if (selection.notVisibleLandmarkId !== null) {
    const notVisible = resolveNearby(selection.notVisibleLandmarkId);
    if (!(notVisible.distanceM > minM)) {
      throw new CoreValidationError(
        "INVALID_INTERVAL",
        "notVisibleLandmarkId must be farther than the farthest visible landmark",
      );
    }
    return { minM, maxM: notVisible.distanceM };
  }

  // Nearest nearby landmark strictly farther than minM.
  let maxM: number | null = null;
  for (const [id, distanceM] of distances) {
    if (id === selection.visibleLandmarkId) continue;
    if (distanceM > LANDMARK_MAX_DISTANCE_M || distanceM <= minM) continue;
    if (maxM === null || distanceM < maxM) maxM = distanceM;
  }

  if (maxM === null && selection.noneVisible) {
    const anyNearby = [...distances.values()].some(
      (distanceM) => distanceM <= LANDMARK_MAX_DISTANCE_M,
    );
    if (anyNearby) {
      throw new CoreValidationError(
        "INVALID_INTERVAL",
        "Nearest landmark is at the reporter's position; interval is empty",
      );
    }
    throw new CoreValidationError(
      "INVALID_SELECTION",
      "noneVisible requires at least one landmark within range; use generic mode",
    );
  }
  if (maxM !== null && !(minM < maxM)) {
    throw new CoreValidationError("INVALID_INTERVAL", "Interval is empty");
  }

  return { minM, maxM };
}

export interface ReportIntervalInput {
  mode: ReportMode;
  user: LatLon;
  landmarks: readonly Landmark[];
  visibleLandmarkId?: string | null;
  notVisibleLandmarkId?: string | null;
  allVisible?: boolean;
  noneVisible?: boolean;
  genericBand?: number | null;
}

/** Recompute the interval a report encodes from server-side inputs (never trust client distances). */
export function computeReportInterval(input: ReportIntervalInput): VisibilityInterval {
  if (input.mode === "generic") {
    if (input.genericBand === null || input.genericBand === undefined) {
      throw new CoreValidationError(
        "INVALID_GENERIC_BAND",
        "genericBand is required for generic mode",
      );
    }
    return intervalFromGenericBand(input.genericBand);
  }

  if (input.mode === "landmark") {
    return computeLandmarkInterval(input.user, input.landmarks, {
      visibleLandmarkId: input.visibleLandmarkId ?? null,
      notVisibleLandmarkId: input.notVisibleLandmarkId ?? null,
      allVisible: input.allVisible ?? false,
      noneVisible: input.noneVisible ?? false,
    });
  }

  throw new CoreValidationError("INVALID_REPORT", `Unknown report mode: ${String(input.mode)}`);
}
