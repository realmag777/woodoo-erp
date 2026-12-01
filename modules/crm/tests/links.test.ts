// tel: and mailto: links of a contact (user testing C16): only a number or an address.
import { describe, expect, it } from "vitest";

import { firstText, mailHref, telHref } from "../links";

describe("contact links", () => {
  it("take the first non-empty item of a list", () => {
    expect(firstText([" ", " 600 000 101 ", "961 000 000"])).toBe("600 000 101");
    expect(firstText([])).toBeNull();
    expect(firstText("600")).toBeNull();
  });

  it("make a tel: target of digits and a leading +", () => {
    expect(telHref("+34 600 000 101")).toBe("tel:+34600000101");
    expect(telHref("(96) 100-00-00")).toBe("tel:961000000");
    expect(telHref("ext. 12")).toBeNull();
    expect(telHref("javascript:alert(1)")).toBeNull();
  });

  it("make a mailto: target of an address only", () => {
    expect(mailHref("ana@ejemplo.es")).toBe("mailto:ana@ejemplo.es");
    expect(mailHref("no es correo")).toBeNull();
    expect(mailHref("a@b?subject=<x>")).toBeNull();
  });
});
