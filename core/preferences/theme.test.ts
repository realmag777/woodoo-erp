import { describe, expect, it } from "vitest";

import { defaultTheme, isTheme, parseTheme, themes } from "./theme";

describe("theme", () => {
  it("offers light, dark and system, with system as the default", () => {
    expect(themes).toEqual(["light", "dark", "system"]);
    expect(defaultTheme).toBe("system");
  });

  it.each([["light"], ["dark"], ["system"]])("keeps %s", (value) => {
    expect(parseTheme(value)).toBe(value);
    expect(isTheme(value)).toBe(true);
  });

  it.each([[undefined], [""], ["DARK"], ["blue"], ['dark" onload="x']])(
    "falls back to system for %j",
    (value) => {
      expect(parseTheme(value)).toBe("system");
    },
  );
});
