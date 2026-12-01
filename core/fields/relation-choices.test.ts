// The relation picker's options (user testing C08, C12): narrowed to the sibling's record, typed
// text matched without accents or case.
import { describe, expect, it } from "vitest";

import { foldText, matchesWords, relationChoices, searchWords } from "./relation-choices";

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

  it("match every word typed, in any order, spaces collapsed (round 2, P01)", () => {
    expect(searchWords("  Ana   Martinez ")).toEqual(["Ana", "Martinez"]);
    expect(searchWords("   ")).toEqual([]);
    expect(searchWords("a b c d e f g h i j")).toHaveLength(8);
    expect(matchesWords("Martillo de carpintero 500 g", "martillo carpintero")).toBe(true);
    expect(matchesWords("Ana Martínez", "martinez  ana")).toBe(true);
    expect(matchesWords("Camiseta de trabajo reflectante", "camiseta reflec")).toBe(true);
    expect(matchesWords("Ana Martínez", "ana lopez")).toBe(false);
    expect(matchesWords("Ana Martínez", "")).toBe(true);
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
