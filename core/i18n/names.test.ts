import { describe, expect, it } from "vitest";

import { ownLanguageName } from "./names";
import { countryName, snapshotAddressText } from "./regions";

describe("language names (user testing R01)", () => {
  it("names each language in itself, with a capital letter", () => {
    expect(ownLanguageName("es")).toBe("Español");
    expect(ownLanguageName("en")).toBe("English");
  });
});

describe("snapshot addresses (issued invoice history)", () => {
  it("reads the country by its name, on one line", () => {
    expect(snapshotAddressText("Avenida del Puerto 123\n46023 Valencia\nValencia, ES", "es")).toBe(
      "Avenida del Puerto 123, 46023 Valencia, Valencia, España",
    );
    expect(snapshotAddressText("Calle Mayor 1\nES", "en")).toBe("Calle Mayor 1, Spain");
    expect(snapshotAddressText("Calle\n46001 Valencia, España", "es")).toBe(
      "Calle, 46001 Valencia, España",
    );
    expect(snapshotAddressText("", "es")).toBe("");
    expect(countryName(" FR ", "es")).toBe("Francia");
    expect(countryName("Narnia", "es")).toBe("Narnia");
  });
});
