// The shell's language switch (DIRECTRICES 4.3): a signed-in person's choice goes through their
// own-record path (core.user, the locale only) and the cookie; a guest's only into the cookie;
// unknown languages and failures change nothing visible.
import { describe, expect, it, vi } from "vitest";

import { switchLanguage, type LanguageSwitchDeps } from "./language";

const person = { kind: "human" as const, userId: "00000000-0000-4000-8000-000000000001" };

function deps(actor: LanguageSwitchDeps["actor"], fail?: "save" | "cookie") {
  return {
    actor,
    saveOwn: vi.fn(async () => {
      if (fail === "save") throw new Error("refused");
    }),
    setCookie: vi.fn(async () => {
      if (fail === "cookie") throw new Error("no cookies");
    }),
    onError: vi.fn(),
  };
}

describe("switchLanguage", () => {
  it("saves a signed-in person's language in their profile and the cookie", async () => {
    const d = deps(person);
    expect(await switchLanguage(d, "en")).toEqual({ status: "saved", locale: "en" });
    expect(d.saveOwn).toHaveBeenCalledWith(person, "core.user", { locale: "en" });
    expect(d.setCookie).toHaveBeenCalledWith("en");
  });

  it("gives a guest the cookie only", async () => {
    const d = deps(null);
    expect(await switchLanguage(d, "es")).toEqual({ status: "saved", locale: "es" });
    expect(d.saveOwn).not.toHaveBeenCalled();
    expect(d.setCookie).toHaveBeenCalledWith("es");
  });

  it.each([["ru"], [""], [null], [{ locale: "en" }], [["en"]]])("refuses %j", async (input) => {
    const d = deps(person);
    expect(await switchLanguage(d, input)).toEqual({ status: "invalid" });
    expect(d.saveOwn).not.toHaveBeenCalled();
    expect(d.setCookie).not.toHaveBeenCalled();
  });

  it("reports a refused save without setting the cookie", async () => {
    const d = deps(person, "save");
    expect(await switchLanguage(d, "en")).toEqual({ status: "error" });
    expect(d.setCookie).not.toHaveBeenCalled();
    expect(d.onError).toHaveBeenCalledOnce();
    // Without an error port it still answers.
    expect(
      await switchLanguage({ ...deps(null, "cookie"), onError: undefined } as never, "en"),
    ).toEqual({ status: "error" });
  });
});
