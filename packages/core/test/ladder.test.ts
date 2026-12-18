import { describe, expect, it } from "vitest";
import {
  CITY,
  CoreValidationError,
  GENERIC_BANDS_M,
  LADDER_BANDS_M,
  computeLandmarkInterval,
  computeReportInterval,
  haversineMeters,
  intervalFromGenericBand,
  selectLandmarksForLadder,
  type CoreErrorCode,
  type Landmark,
  type LandmarkType,
  type LatLon,
} from "../src/index.js";

const USER: LatLon = CITY.center;
const METRES_PER_DEG_LAT = (6371000 * Math.PI) / 180;

function makeLandmark(
  id: string,
  latitude: number,
  longitude: number,
  prominence: number,
  type: LandmarkType = "other",
): Landmark {
  return { id, name: `Landmark ${id}`, type, lat: latitude, lon: longitude, prominence };
}

/** Landmark due north of `from` at (approximately exact) `meters`. */
function northOf(
  from: LatLon,
  meters: number,
  id: string,
  prominence: number,
  type: LandmarkType = "other",
): Landmark {
  return makeLandmark(id, from.lat + meters / METRES_PER_DEG_LAT, from.lon, prominence, type);
}

function expectCoreError(fn: () => unknown, code: CoreErrorCode): void {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(CoreValidationError);
  expect((caught as CoreValidationError).code).toBe(code);
}

describe("ladder selection", () => {
  const landmarks: Landmark[] = [
    northOf(USER, 30, "water-tower-small", 0.4, "water_tower"),
    northOf(USER, 40, "water-tower-big", 0.7, "water_tower"),
    northOf(USER, 80, "temple", 0.5, "place_of_worship"),
    northOf(USER, 180, "station", 0.3, "railway_station"),
    northOf(USER, 300, "tower", 0.6, "tower"),
    northOf(USER, 500, "bridge", 0.2, "bridge"),
    northOf(USER, 700, "chimney-low", 0.1, "chimney"),
    northOf(USER, 800, "chimney-high", 0.9, "chimney"),
    northOf(USER, 1500, "mast", 0.8, "mast"),
    northOf(USER, 2500, "too-far", 1.0, "building"),
  ];

  it("picks one landmark per band, the most prominent, sorted by distance", () => {
    const result = selectLandmarksForLadder(USER, landmarks);
    expect(result.mode).toBe("landmark");
    expect(result.items.map((item) => item.landmark.id)).toEqual([
      "water-tower-big",
      "temple",
      "station",
      "tower",
      "bridge",
      "chimney-high",
      "mast",
    ]);
    expect(result.items.map((item) => item.bandIndex)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(result.items).toHaveLength(LADDER_BANDS_M.length);

    const distances = result.items.map((item) => item.distanceM);
    expect([...distances].sort((a, b) => a - b)).toEqual(distances);
    expect(result.items[0]!.distanceM).toBeCloseTo(40, 2);
    expect(result.items[6]!.distanceM).toBeCloseTo(1500, 2);
  });

  it("falls back to generic when fewer than 3 landmarks are nearby", () => {
    const two = [northOf(USER, 40, "a", 0.9), northOf(USER, 300, "b", 0.5)];
    const result = selectLandmarksForLadder(USER, two);
    expect(result.mode).toBe("generic");
    expect(result.items).toHaveLength(2);
  });

  it("switches to landmark mode with exactly 3 landmarks", () => {
    const three = [
      northOf(USER, 40, "a", 0.9),
      northOf(USER, 80, "b", 0.5),
      northOf(USER, 1600, "c", 0.4),
    ];
    const result = selectLandmarksForLadder(USER, three);
    expect(result.mode).toBe("landmark");
    expect(result.items.map((item) => item.landmark.id)).toEqual(["a", "b", "c"]);
    expect(result.items.map((item) => item.bandIndex)).toEqual([0, 1, 6]);
  });

  it("places landmarks by band with lower-inclusive / upper-exclusive edges, excluding >= 2000 m", () => {
    // Use tiny offsets from exact edges so floating-point haversine noise cannot flip the case.
    const edgeLandmarks: Landmark[] = [
      northOf(USER, 59.99, "lt60", 0.5),
      northOf(USER, 60.01, "gt60", 0.5),
      northOf(USER, 120.01, "gt120", 0.5),
      northOf(USER, 1000.01, "gt1000", 0.5),
    ];
    const result = selectLandmarksForLadder(USER, edgeLandmarks);
    expect(result.mode).toBe("landmark");
    expect(result.items.map((item) => [item.landmark.id, item.bandIndex])).toEqual([
      ["lt60", 0],
      ["gt60", 1],
      ["gt120", 2],
      ["gt1000", 6],
    ]);

    const nearTop = selectLandmarksForLadder(USER, [
      northOf(USER, 100.01, "a", 0.5),
      northOf(USER, 150.01, "b", 0.5),
      northOf(USER, 1999.99, "lt2000", 0.5),
    ]);
    expect(nearTop.mode).toBe("landmark");
    expect(nearTop.items.map((item) => [item.landmark.id, item.bandIndex])).toEqual([
      ["a", 1],
      ["b", 2],
      ["lt2000", 6],
    ]);

    const beyond = selectLandmarksForLadder(USER, [northOf(USER, 2000.01, "gt2000", 0.5)]);
    expect(beyond.mode).toBe("generic");
    expect(beyond.items).toEqual([]);
  });

  it("breaks prominence ties by nearer distance, then by id", () => {
    const sameProminence = [northOf(USER, 45, "farther", 0.5), northOf(USER, 35, "nearer", 0.5)];
    expect(selectLandmarksForLadder(USER, sameProminence).items[0]!.landmark.id).toBe("nearer");

    const lonOffset = 0.0004;
    const sameDistance = [
      makeLandmark("b", USER.lat, USER.lon + lonOffset, 0.5),
      makeLandmark("a", USER.lat, USER.lon - lonOffset, 0.5),
    ];
    const result = selectLandmarksForLadder(USER, sameDistance);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.landmark.id).toBe("a");
  });

  it("returns generic mode with no landmarks", () => {
    expect(selectLandmarksForLadder(USER, [])).toEqual({ mode: "generic", items: [] });
  });
});

describe("generic bands", () => {
  it("maps every index to the configured fixed bands", () => {
    expect(GENERIC_BANDS_M).toHaveLength(7);
    expect(intervalFromGenericBand(0)).toEqual({ minM: 0, maxM: 50 });
    expect(intervalFromGenericBand(1)).toEqual({ minM: 50, maxM: 100 });
    expect(intervalFromGenericBand(2)).toEqual({ minM: 100, maxM: 200 });
    expect(intervalFromGenericBand(3)).toEqual({ minM: 200, maxM: 500 });
    expect(intervalFromGenericBand(4)).toEqual({ minM: 500, maxM: 1000 });
    expect(intervalFromGenericBand(5)).toEqual({ minM: 1000, maxM: 2000 });
    expect(intervalFromGenericBand(6)).toEqual({ minM: 2000, maxM: null });
  });

  it("rejects invalid band indices", () => {
    for (const bad of [-1, 7, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expectCoreError(() => intervalFromGenericBand(bad), "INVALID_GENERIC_BAND");
    }
  });
});

describe("landmark selections to intervals", () => {
  const nearby: Landmark[] = [
    northOf(USER, 40, "at40", 0.5),
    northOf(USER, 100, "at100", 0.6),
    northOf(USER, 150, "at150", 0.3),
    northOf(USER, 300, "at300", 0.8),
    northOf(USER, 1500, "at1500", 0.7),
    northOf(USER, 3500, "at3500", 1.0),
  ];

  const emptySelection = {
    visibleLandmarkId: null,
    notVisibleLandmarkId: null,
    allVisible: false,
    noneVisible: false,
  };

  it("noneVisible: a = 0, b = nearest landmark distance", () => {
    const interval = computeLandmarkInterval(USER, nearby, {
      ...emptySelection,
      noneVisible: true,
    });
    expect(interval.minM).toBe(0);
    expect(interval.maxM!).toBeCloseTo(40, 2);
  });

  it("visible landmark: a = its distance, b = nearest not-visible landmark farther than a", () => {
    const interval = computeLandmarkInterval(USER, nearby, {
      ...emptySelection,
      visibleLandmarkId: "at100",
    });
    expect(interval.minM).toBeCloseTo(100, 2);
    expect(interval.maxM!).toBeCloseTo(150, 2);
  });

  it("unbounded when no nearby landmark is farther than the visible one", () => {
    const interval = computeLandmarkInterval(USER, nearby, {
      ...emptySelection,
      visibleLandmarkId: "at1500",
    });
    expect(interval.minM).toBeCloseTo(1500, 2);
    expect(interval.maxM).toBeNull();
  });

  it("allVisible: a = farthest ladder landmark, b = unbounded", () => {
    const interval = computeLandmarkInterval(USER, nearby, {
      ...emptySelection,
      allVisible: true,
    });
    // at3500 is beyond the 2000 m ladder top and is not counted.
    expect(interval.minM).toBeCloseTo(1500, 2);
    expect(interval.maxM).toBeNull();
  });

  it("explicit notVisibleLandmarkId farther than the visible landmark wins", () => {
    const interval = computeLandmarkInterval(USER, nearby, {
      ...emptySelection,
      visibleLandmarkId: "at100",
      notVisibleLandmarkId: "at300",
    });
    expect(interval.minM).toBeCloseTo(100, 2);
    expect(interval.maxM!).toBeCloseTo(300, 2);
  });

  it("explicit notVisibleLandmarkId works with noneVisible", () => {
    const interval = computeLandmarkInterval(USER, nearby, {
      ...emptySelection,
      noneVisible: true,
      notVisibleLandmarkId: "at300",
    });
    expect(interval.minM).toBe(0);
    expect(interval.maxM!).toBeCloseTo(300, 2);
  });

  it("rejects a notVisibleLandmarkId that is not farther than the visible one", () => {
    expectCoreError(
      () =>
        computeLandmarkInterval(USER, nearby, {
          ...emptySelection,
          visibleLandmarkId: "at300",
          notVisibleLandmarkId: "at100",
        }),
      "INVALID_INTERVAL",
    );
    expectCoreError(
      () =>
        computeLandmarkInterval(USER, nearby, {
          ...emptySelection,
          visibleLandmarkId: "at100",
          notVisibleLandmarkId: "at100",
        }),
      "INVALID_INTERVAL",
    );
  });

  it("rejects unknown landmark IDs and landmarks beyond 3 km", () => {
    expectCoreError(
      () =>
        computeLandmarkInterval(USER, nearby, {
          ...emptySelection,
          visibleLandmarkId: "nope",
        }),
      "UNKNOWN_LANDMARK",
    );
    expectCoreError(
      () =>
        computeLandmarkInterval(USER, nearby, {
          ...emptySelection,
          visibleLandmarkId: "at100",
          notVisibleLandmarkId: "nope",
        }),
      "UNKNOWN_LANDMARK",
    );
    expectCoreError(
      () =>
        computeLandmarkInterval(USER, nearby, {
          ...emptySelection,
          visibleLandmarkId: "at3500",
        }),
      "LANDMARK_OUT_OF_RANGE",
    );
    expectCoreError(
      () =>
        computeLandmarkInterval(USER, nearby, {
          ...emptySelection,
          visibleLandmarkId: "at300",
          notVisibleLandmarkId: "at3500",
        }),
      "LANDMARK_OUT_OF_RANGE",
    );
  });

  it("rejects ambiguous or missing selections", () => {
    const conflicts = [
      { allVisible: true, noneVisible: true },
      { allVisible: true, visibleLandmarkId: "at100" },
      { noneVisible: true, visibleLandmarkId: "at100" },
      { allVisible: true, notVisibleLandmarkId: "at300" },
      {},
    ];
    for (const partial of conflicts) {
      expectCoreError(
        () => computeLandmarkInterval(USER, nearby, { ...emptySelection, ...partial }),
        "INVALID_SELECTION",
      );
    }
  });

  it("noneVisible without any nearby landmark is invalid (use generic mode)", () => {
    const farOnly = [northOf(USER, 3500, "far1", 0.9), northOf(USER, 4000, "far2", 0.8)];
    expectCoreError(
      () =>
        computeLandmarkInterval(USER, farOnly, {
          ...emptySelection,
          noneVisible: true,
        }),
      "INVALID_SELECTION",
    );
  });

  it("allVisible requires a ladder landmark", () => {
    const farOnly = [northOf(USER, 3500, "far1", 0.9)];
    expectCoreError(
      () =>
        computeLandmarkInterval(USER, farOnly, {
          ...emptySelection,
          allVisible: true,
        }),
      "INVALID_SELECTION",
    );
  });

  it("noneVisible when the nearest landmark is at the reporter's position is an empty interval", () => {
    const atUser = [makeLandmark("here", USER.lat, USER.lon, 0.9)];
    expectCoreError(
      () =>
        computeLandmarkInterval(USER, atUser, {
          ...emptySelection,
          noneVisible: true,
        }),
      "INVALID_INTERVAL",
    );
  });

  it("computes the same interval regardless of input landmark ordering", () => {
    const reversed = [...nearby].reverse();
    const selection = { ...emptySelection, visibleLandmarkId: "at100" };
    const forward = computeLandmarkInterval(USER, nearby, selection);
    const backward = computeLandmarkInterval(USER, reversed, selection);
    expect(backward.minM).toBeCloseTo(forward.minM, 9);
    expect(backward.maxM!).toBeCloseTo(forward.maxM!, 9);
    // sanity: haversine along the meridian matches our placement helper
    expect(haversineMeters(USER, { lat: nearby[1]!.lat, lon: nearby[1]!.lon })).toBeCloseTo(100, 2);
  });
});

describe("computeReportInterval", () => {
  const landmarks = [northOf(USER, 80, "temple", 0.5)];

  it("handles generic mode", () => {
    expect(
      computeReportInterval({ mode: "generic", user: USER, landmarks: [], genericBand: 3 }),
    ).toEqual({ minM: 200, maxM: 500 });
    expectCoreError(
      () => computeReportInterval({ mode: "generic", user: USER, landmarks: [] }),
      "INVALID_GENERIC_BAND",
    );
    expectCoreError(
      () =>
        computeReportInterval({ mode: "generic", user: USER, landmarks: [], genericBand: null }),
      "INVALID_GENERIC_BAND",
    );
  });

  it("handles landmark mode", () => {
    expect(
      computeReportInterval({
        mode: "landmark",
        user: USER,
        landmarks,
        visibleLandmarkId: "temple",
      }),
    ).toEqual({ minM: expect.closeTo(80, 3), maxM: null });
    expect(
      computeReportInterval({
        mode: "landmark",
        user: USER,
        landmarks,
        noneVisible: true,
      }),
    ).toEqual({ minM: 0, maxM: expect.closeTo(80, 3) });
  });

  it("rejects an unknown mode at runtime", () => {
    expectCoreError(
      () =>
        computeReportInterval({
          mode: "satellite" as unknown as "generic",
          user: USER,
          landmarks: [],
        }),
      "INVALID_REPORT",
    );
  });
});
