// A unit after every quantity (user testing round 2, C10): "3,25 kg", and a free-text line's
// number alone.
import { describe, expect, it } from "vitest";

import { withUnit } from "../api";

const label = (key: string) =>
  ({ "inventory.units.kg": "kg", "inventory.units.ud": "ud" })[key] ?? key;

describe("quantities with their unit", () => {
  it("add the product's unit, and nothing without one", () => {
    expect(withUnit("3,25", "kg", label)).toBe("3,25 kg");
    expect(withUnit("1", "ud", label)).toBe("1 ud");
    expect(withUnit("2", undefined, label)).toBe("2");
  });
});
