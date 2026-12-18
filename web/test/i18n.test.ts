import { describe, expect, it } from "vitest";
import type { ConfidenceLevel, VisibilityCategory } from "@kohra/core";
import {
  EN,
  HI,
  MESSAGES,
  UNITS,
  bandWords,
  categoryLabel,
  confidenceLabel,
  detectLang,
  translate,
  translateBand,
  type MessageKey,
} from "../src/i18n.js";

const CATEGORIES: readonly VisibilityCategory[] = [
  "very_dense",
  "dense",
  "moderate",
  "shallow",
  "mist",
  "clear",
];
const LEVELS: readonly ConfidenceLevel[] = ["high", "medium", "low"];

describe("dictionaries", () => {
  it("keeps English and Hindi key sets identical", () => {
    expect(Object.keys(HI).sort()).toEqual(Object.keys(EN).sort());
    expect(Object.keys(MESSAGES.hi).sort()).toEqual(Object.keys(EN).sort());
  });

  it("has non-empty copy for every key in both languages", () => {
    for (const lang of ["en", "hi"] as const) {
      for (const [key, value] of Object.entries(MESSAGES[lang])) {
        expect(value.trim(), `${lang}.${key}`).not.toBe("");
      }
    }
  });

  it("actually translates the interface into Hindi", () => {
    expect(HI.reportButton).not.toBe(EN.reportButton);
    expect(HI.simBadge).not.toBe(EN.simBadge);
    expect(HI.drawerTitle).not.toBe(EN.drawerTitle);
    expect(HI.sourceSim).not.toBe(EN.sourceSim);
    expect(HI.languageButton).toBe("English");
    expect(EN.languageButton).toBe("हिंदी");
  });

  it("keeps the simulated-data label explicit in English", () => {
    expect(EN.simBadge).toBe("Simulated demo data");
    expect(EN.simBanner).toContain("Simulated demo data");
    expect(EN.simBanner.toLowerCase()).toContain("not real");
  });

  it("has the required disclosure and attribution copy", () => {
    expect(EN.updatedJustNow).toBe("Updated just now");
    expect(EN.updatedMinAgo).toBe("Updated {n} min ago");
    expect(EN.drawerSummary).toBe("About {median}, probably between {p10} and {p90}.");
    expect(EN.legendConfidenceNote.toLowerCase()).toContain("hatched");
  });
});

describe("translate", () => {
  it("substitutes named placeholders", () => {
    expect(translate("en", "updatedMinAgo", { n: 7 })).toBe("Updated 7 min ago");
    expect(translate("hi", "updatedMinAgo", { n: 7 })).toBe("7 मिनट पहले अपडेट हुआ");
    expect(translate("en", "chartPrior")).toBe("Forecast prior");
  });

  it("leaves unknown placeholders visible and ignores extra vars", () => {
    expect(translate("en", "updatedMinAgo")).toBe("Updated {n} min ago");
    expect(translate("en", "updatedMinAgo", { other: 1 })).toBe("Updated {n} min ago");
    expect(translate("en", "cancel", { n: 1 })).toBe("Cancel");
  });
});

describe("detectLang", () => {
  it("prefers a valid stored choice", () => {
    expect(detectLang("hi", "en-US")).toBe("hi");
    expect(detectLang("en", "hi-IN")).toBe("en");
  });

  it("falls back to the browser language and then English", () => {
    expect(detectLang(null, "hi-IN")).toBe("hi");
    expect(detectLang(null, "HI")).toBe("hi");
    expect(detectLang(null, "en-IN")).toBe("en");
    expect(detectLang(null, "fr-FR")).toBe("en");
    expect(detectLang("fr", "hi-IN")).toBe("hi");
    expect(detectLang("", undefined)).toBe("en");
  });
});

describe("localized labels", () => {
  it("formats visibility intervals in both languages", () => {
    expect(translateBand("en", 0, 50)).toBe("Under 50 m");
    expect(translateBand("en", 100, 200)).toBe("100 m–200 m");
    expect(translateBand("en", 2000, null)).toBe("2 km or more");
    expect(translateBand("hi", 0, 50)).toBe("50 मी से कम");
    expect(translateBand("hi", 100, 200)).toBe("100 मी–200 मी");
    expect(translateBand("hi", 2000, null)).toBe("2 किमी या अधिक");
    expect(UNITS.hi).toEqual({ m: "मी", km: "किमी" });
  });

  it("exposes band words for the legend", () => {
    expect(bandWords("en").underValue("50 m")).toBe("Under 50 m");
    expect(bandWords("en").orMoreValue("37 km")).toBe("37 km or more");
    expect(bandWords("hi").underValue("50 मी")).toBe("50 मी से कम");
  });

  it("labels every visibility category", () => {
    for (const category of CATEGORIES) {
      const key = `cat_${category}` as MessageKey;
      expect(categoryLabel("en", category)).toBe(EN[key]);
      expect(categoryLabel("hi", category)).toBe(HI[key]);
      expect(categoryLabel("hi", category)).not.toBe(categoryLabel("en", category));
    }
  });

  it("labels every confidence level", () => {
    for (const level of LEVELS) {
      const key = `conf_${level}` as MessageKey;
      expect(confidenceLabel("en", level)).toBe(EN[key]);
      expect(confidenceLabel("hi", level)).toBe(HI[key]);
    }
  });
});
