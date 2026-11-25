import { describe, expect, it } from "vitest";

import { isSidebarState, parseSidebar, SIDEBAR_COOKIE } from "./sidebar";

describe("sidebar state", () => {
  it("is expanded unless the cookie says collapsed", () => {
    expect(SIDEBAR_COOKIE).toBe("woodoo_sidebar");
    expect(parseSidebar("collapsed")).toBe("collapsed");
    expect(parseSidebar("expanded")).toBe("expanded");
    for (const value of [undefined, null, "", "COLLAPSED", "wide", 1]) {
      expect(parseSidebar(value)).toBe("expanded");
      expect(isSidebarState(value)).toBe(false);
    }
  });
});
