import { describe, expect, it } from "vitest";
import {
  EN_UNITS,
  ageMinutes,
  elapsedMinutes,
  formatBandLabel,
  formatConfidencePercent,
  formatDistance,
  formatLatLon,
  formatVisibility,
  formatWeight,
  type BandLabelWords,
} from "../src/lib/format.js";

const EN_WORDS: BandLabelWords = {
  underValue: (value) => `Under ${value}`,
  orMoreValue: (value) => `${value} or more`,
};

const HI_UNITS = { m: "मी", km: "किमी" };

describe("formatVisibility", () => {
  it("formats metres below 100 m to the nearest metre", () => {
    expect(formatVisibility(23.4)).toBe("23 m");
    expect(formatVisibility(99.6)).toBe("100 m");
    expect(formatVisibility(50)).toBe("50 m");
  });

  it("rounds 100 m to 1 km values to the nearest 10 m", () => {
    expect(formatVisibility(100)).toBe("100 m");
    expect(formatVisibility(324)).toBe("320 m");
    expect(formatVisibility(325)).toBe("330 m");
    expect(formatVisibility(949)).toBe("950 m");
  });

  it("rolls over to kilometres near the boundary", () => {
    expect(formatVisibility(950)).toBe("950 m");
    expect(formatVisibility(999)).toBe("1 km");
    expect(formatVisibility(1000)).toBe("1 km");
    expect(formatVisibility(1200)).toBe("1.2 km");
    expect(formatVisibility(1500)).toBe("1.5 km");
    expect(formatVisibility(9990)).toBe("10 km");
    expect(formatVisibility(12_000)).toBe("12 km");
    expect(formatVisibility(37_200)).toBe("37 km");
  });

  it("handles zero, negatives and non-finite values", () => {
    expect(formatVisibility(0)).toBe("0 m");
    expect(formatVisibility(-5)).toBe("0 m");
    expect(formatVisibility(Number.NaN)).toBe("0 m");
    expect(formatVisibility(Number.POSITIVE_INFINITY)).toBe("0 m");
  });

  it("uses localized units when provided", () => {
    expect(formatVisibility(320, HI_UNITS)).toBe("320 मी");
    expect(formatVisibility(1500, HI_UNITS)).toBe("1.5 किमी");
    expect(formatVisibility(12_000, HI_UNITS)).toBe("12 किमी");
    expect(formatDistance(400, EN_UNITS)).toBe("400 m");
  });
});

describe("formatBandLabel", () => {
  it("labels under, bounded and unbounded intervals", () => {
    expect(formatBandLabel(0, 50, EN_WORDS)).toBe("Under 50 m");
    expect(formatBandLabel(100, 200, EN_WORDS)).toBe("100 m–200 m");
    expect(formatBandLabel(1000, 2000, EN_WORDS)).toBe("1 km–2 km");
    expect(formatBandLabel(2000, null, EN_WORDS)).toBe("2 km or more");
  });

  it("clamps a negative lower bound and uses localized units", () => {
    const hiWords: BandLabelWords = {
      underValue: (value) => `${value} से कम`,
      orMoreValue: (value) => `${value} या अधिक`,
    };
    expect(formatBandLabel(-10, 50, hiWords, HI_UNITS)).toBe("50 मी से कम");
    expect(formatBandLabel(2000, null, hiWords, HI_UNITS)).toBe("2 किमी या अधिक");
  });
});

describe("time and confidence formatting", () => {
  it("clamps elapsed minutes at zero and floors partial minutes", () => {
    expect(elapsedMinutes(1_000_000, 1_000_000)).toBe(0);
    expect(elapsedMinutes(1_000_000, 1_000_000 + 59_999)).toBe(0);
    expect(elapsedMinutes(1_000_000, 1_000_000 + 60_000)).toBe(1);
    expect(elapsedMinutes(1_000_000, 1_000_000 + 185_000)).toBe(3);
    expect(elapsedMinutes(1_000_000, 999_000)).toBe(0);
  });

  it("floors non-negative report ages", () => {
    expect(ageMinutes(12.9)).toBe(12);
    expect(ageMinutes(0.4)).toBe(0);
    expect(ageMinutes(-3)).toBe(0);
    expect(ageMinutes(Number.NaN)).toBe(0);
  });

  it("formats confidence as a clamped whole percentage", () => {
    expect(formatConfidencePercent(0)).toBe("0%");
    expect(formatConfidencePercent(0.724)).toBe("72%");
    expect(formatConfidencePercent(1.4)).toBe("100%");
    expect(formatConfidencePercent(-0.2)).toBe("0%");
  });

  it("formats report weights with two decimals", () => {
    expect(formatWeight(0.6183)).toBe("0.62");
    expect(formatWeight(1)).toBe("1.00");
  });
});

describe("formatLatLon", () => {
  it("formats Patna coordinates with hemispheres", () => {
    expect(formatLatLon(25.615, 85.142)).toEqual({
      lat: "25.615° N",
      lon: "85.142° E",
      combined: "25.615° N, 85.142° E",
    });
  });

  it("handles southern and western hemispheres", () => {
    expect(formatLatLon(-33.8688, -70.6693).combined).toBe("33.869° S, 70.669° W");
  });
});
