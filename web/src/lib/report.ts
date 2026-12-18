/** Build the API submission and the preview interval for a one-tap report choice. */

import {
  CoreValidationError,
  computeReportInterval,
  type Landmark,
  type ReportMode,
  type ReportSubmission,
  type VisibilityInterval,
} from "@kohra/core";
import type { GeoFix } from "./geolocation.js";

export type ReportChoice =
  | { kind: "none" }
  | { kind: "all" }
  | { kind: "landmark"; landmarkId: string }
  | { kind: "generic"; bandIndex: number };

export interface ReportDraft {
  fix: GeoFix;
  mode: ReportMode;
  choice: ReportChoice;
}

export type ReportChoiceFields = Pick<
  ReportSubmission,
  | "mode"
  | "visibleLandmarkId"
  | "notVisibleLandmarkId"
  | "allVisible"
  | "noneVisible"
  | "genericBand"
>;

/** Map a UI choice to the raw fields the API expects (no distances are ever sent). */
export function choiceFields(mode: ReportMode, choice: ReportChoice): ReportChoiceFields {
  if (mode === "generic") {
    if (choice.kind !== "generic") {
      throw new Error("Generic mode requires a generic band choice");
    }
    return { mode: "generic", genericBand: choice.bandIndex };
  }

  if (choice.kind === "none") return { mode: "landmark", noneVisible: true };
  if (choice.kind === "all") return { mode: "landmark", allVisible: true };
  if (choice.kind === "landmark") {
    return { mode: "landmark", visibleLandmarkId: choice.landmarkId };
  }
  throw new Error("Landmark mode requires a landmark, none-visible or all-visible choice");
}

/**
 * Compute the same interval the API will recompute server-side. Returns null when
 * the selection is not valid for these landmarks (e.g. no landmark within range).
 */
export function previewReportInterval(
  draft: ReportDraft,
  landmarks: readonly Landmark[],
): VisibilityInterval | null {
  try {
    const fields = choiceFields(draft.mode, draft.choice);
    return computeReportInterval({
      ...fields,
      user: { lat: draft.fix.lat, lon: draft.fix.lon },
      landmarks,
    });
  } catch (error) {
    if (error instanceof CoreValidationError) return null;
    throw error;
  }
}

/** Build the POST /v1/reports body. The API ignores anything it did not ask for. */
export function buildReportSubmission(deviceId: string, draft: ReportDraft): ReportSubmission {
  return {
    deviceId,
    lat: draft.fix.lat,
    lon: draft.fix.lon,
    accuracyM: Math.max(0, Math.round(draft.fix.accuracyM)),
    ...choiceFields(draft.mode, draft.choice),
  };
}
