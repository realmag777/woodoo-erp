// The relation picker's options (user testing C08, C12): narrowed to the sibling's record, typed
// text matched without accents or case.
import { describe, expect, it } from "vitest";

import { foldText, relationChoices } from "./relation-choices";

const deals = [
  { value: "d1", label: "Riego", group: "benimaclet" },
  { value: "d2", label: "Fontanería", group: "benimaclet" },
  { value: "d3", label: "Tejado", group: "levante" },
];

describe("relation choices", () => {
  it("fold accents and case away", () => {
    expect(foldText("Martínez")).toBe(foldText("martinez"));
    expect(foldText("El Racó")).toContain("raco");
    expect(foldText("XÀTIVA")).toBe("xativa");
  });

  it("offer everything when not narrowed", () => {
    expect(relationChoices(deals, null, null)).toEqual(deals);
  });

  it("offer only the sibling's records, keeping the chosen one", () => {
    expect(relationChoices(deals, "benimaclet", null).map((d) => d.value)).toEqual(["d1", "d2"]);
    expect(relationChoices(deals, "benimaclet", "d3").map((d) => d.value)).toEqual([
      "d1",
      "d2",
      "d3",
    ]);
    expect(relationChoices(deals, "nadie", null)).toEqual([]);
  });
});
