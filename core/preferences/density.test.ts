import { describe, expect, it } from "vitest";

import { DENSITY_COOKIE, isDensity, otherDensity, parseDensity } from "./density";

describe("list density", () => {
  it("is comfortable unless the cookie says compact", () => {
    expect(DENSITY_COOKIE).toBe("woodoo_density");
    expect(parseDensity("compact")).toBe("compact");
    expect(parseDensity("comfortable")).toBe("comfortable");
    for (const value of [undefined, null, "", "COMPACT", "dense", 1, ["compact"], {}]) {
      expect(parseDensity(value)).toBe("comfortable");
      expect(isDensity(value)).toBe(false);
    }
  });

  it("toggles between the two", () => {
    expect(otherDensity("compact")).toBe("comfortable");
    expect(otherDensity("comfortable")).toBe("compact");
  });
});
