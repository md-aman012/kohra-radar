import { describe, expect, it } from "vitest";
import { haversineMeters, selectLandmarksForLadder, type Landmark } from "@kohra/core";
import { buildReportSubmission, choiceFields, previewReportInterval } from "../src/lib/report.js";
import type { GeoFix } from "../src/lib/geolocation.js";

const USER: GeoFix = { lat: 25.6, lon: 85.13, accuracyM: 18.4 };

/** Put a landmark due north of USER at a known haversine distance. */
function landmarkAt(id: string, distanceM: number): Landmark {
  // 1 degree of latitude on the mean Earth radius is ~111,194.93 m.
  return {
    id,
    name: id,
    type: "tower",
    lat: USER.lat + distanceM / 111_194.93,
    lon: USER.lon,
    prominence: 0.5,
  };
}

const NEAR = landmarkAt("near", 90);
const MID = landmarkAt("mid", 280);
const FAR = landmarkAt("far", 700);
const OUTSIDE_RANGE = landmarkAt("too-far", 4200);

describe("choiceFields", () => {
  it("maps landmark choices to raw API fields only", () => {
    expect(choiceFields("landmark", { kind: "none" })).toEqual({
      mode: "landmark",
      noneVisible: true,
    });
    expect(choiceFields("landmark", { kind: "all" })).toEqual({
      mode: "landmark",
      allVisible: true,
    });
    expect(choiceFields("landmark", { kind: "landmark", landmarkId: "lm-1" })).toEqual({
      mode: "landmark",
      visibleLandmarkId: "lm-1",
    });
  });

  it("maps generic band choices", () => {
    expect(choiceFields("generic", { kind: "generic", bandIndex: 3 })).toEqual({
      mode: "generic",
      genericBand: 3,
    });
  });

  it("rejects inconsistent mode/choice combinations", () => {
    expect(() => choiceFields("generic", { kind: "none" })).toThrow();
    expect(() => choiceFields("landmark", { kind: "generic", bandIndex: 0 })).toThrow();
  });
});

describe("buildReportSubmission", () => {
  it("sends raw coordinates and rounded accuracy, never client distances", () => {
    const submission = buildReportSubmission("device-123", {
      fix: { lat: 25.61, lon: 85.14, accuracyM: 18.6 },
      mode: "landmark",
      choice: { kind: "landmark", landmarkId: "mid" },
    });
    expect(submission).toEqual({
      deviceId: "device-123",
      lat: 25.61,
      lon: 85.14,
      accuracyM: 19,
      mode: "landmark",
      visibleLandmarkId: "mid",
    });
    expect("observedAtMs" in submission).toBe(false);
  });

  it("clamps negative accuracy to zero", () => {
    expect(
      buildReportSubmission("device-123", {
        fix: { lat: 25.6, lon: 85.1, accuracyM: -20 },
        mode: "generic",
        choice: { kind: "generic", bandIndex: 0 },
      }).accuracyM,
    ).toBe(0);
  });
});

describe("previewReportInterval", () => {
  const landmarks = [NEAR, MID, FAR, OUTSIDE_RANGE];

  it("shows landmark mode for a dense ladder", () => {
    const ladder = selectLandmarksForLadder(USER, landmarks);
    expect(ladder.mode).toBe("landmark");
    expect(ladder.items.map((item) => item.landmark.id)).toEqual(["near", "mid", "far"]);
  });

  it("farthest visible landmark bounds visibility below, next landmark above", () => {
    const preview = previewReportInterval(
      { fix: USER, mode: "landmark", choice: { kind: "landmark", landmarkId: "mid" } },
      landmarks,
    );
    expect(preview).not.toBeNull();
    expect(preview?.minM).toBeCloseTo(haversineMeters(USER, MID), 6);
    expect(preview?.maxM).toBeCloseTo(haversineMeters(USER, FAR), 6);
  });

  it("farthest ladder landmark gives an unbounded interval (landmarks >3 km ignored)", () => {
    const preview = previewReportInterval(
      { fix: USER, mode: "landmark", choice: { kind: "landmark", landmarkId: "far" } },
      landmarks,
    );
    expect(preview?.maxM).toBeNull();
    expect(preview?.minM).toBeCloseTo(haversineMeters(USER, FAR), 6);
  });

  it("none visible spans from zero to the nearest landmark", () => {
    const preview = previewReportInterval(
      { fix: USER, mode: "landmark", choice: { kind: "none" } },
      landmarks,
    );
    expect(preview?.minM).toBe(0);
    expect(preview?.maxM).toBeCloseTo(haversineMeters(USER, NEAR), 6);
  });

  it("all visible spans from the farthest ladder landmark upward", () => {
    const preview = previewReportInterval(
      { fix: USER, mode: "landmark", choice: { kind: "all" } },
      landmarks,
    );
    expect(preview?.minM).toBeCloseTo(haversineMeters(USER, FAR), 6);
    expect(preview?.maxM).toBeNull();
  });

  it("returns generic bands when the ladder falls back", () => {
    const sparse = [NEAR, MID];
    expect(selectLandmarksForLadder(USER, sparse).mode).toBe("generic");
    expect(
      previewReportInterval(
        { fix: USER, mode: "generic", choice: { kind: "generic", bandIndex: 2 } },
        sparse,
      ),
    ).toEqual({ minM: 100, maxM: 200 });
    expect(
      previewReportInterval(
        { fix: USER, mode: "generic", choice: { kind: "generic", bandIndex: 6 } },
        sparse,
      ),
    ).toEqual({ minM: 2000, maxM: null });
  });

  it("returns null for invalid landmark choices instead of guessing", () => {
    expect(
      previewReportInterval(
        { fix: USER, mode: "landmark", choice: { kind: "landmark", landmarkId: "missing" } },
        landmarks,
      ),
    ).toBeNull();
    expect(
      previewReportInterval(
        { fix: USER, mode: "landmark", choice: { kind: "landmark", landmarkId: "too-far" } },
        landmarks,
      ),
    ).toBeNull();
    expect(
      previewReportInterval(
        { fix: USER, mode: "generic", choice: { kind: "generic", bandIndex: 99 } },
        landmarks,
      ),
    ).toBeNull();
  });
});
