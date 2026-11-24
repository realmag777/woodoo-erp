import { describe, expect, it } from "vitest";

import { cn } from "./utils";

describe("cn", () => {
  it("keeps the text-cell size next to a text colour", () => {
    expect(cn("text-cell", "text-foreground")).toBe("text-cell text-foreground");
  });

  it("lets a later size win over text-cell", () => {
    expect(cn("text-cell", "text-sm")).toBe("text-sm");
  });

  it("merges conflicting utilities and drops falsy values", () => {
    expect(cn("px-2 h-9", false, undefined, "px-4")).toBe("h-9 px-4");
  });
});
