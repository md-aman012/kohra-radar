import { describe, expect, it } from "vitest";
import { APP_NAME, CITY } from "../src/index.js";

describe("scaffold", () => {
  it("exposes the shared city config", () => {
    expect(APP_NAME).toBe("Kohra Radar");
    expect(CITY.id).toBe("patna");
    expect(CITY.bbox.north).toBeGreaterThan(CITY.bbox.south);
  });
});
