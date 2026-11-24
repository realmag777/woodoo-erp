import { describe, expect, it } from "vitest";

import { isMalformedRecordPath, isProtectedPage, proxyAnswer } from "./proxy-routes";

const recordPaths = ["/settings/users"];
const id = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
const at = (pathname: string, search = "") => ({ pathname, search });

describe("early answers of proxy.ts", () => {
  it("protects the home page and Settings, not the sign-in pages or the API", () => {
    for (const path of ["/", "/settings", "/settings/company", "/settings/users/x"]) {
      expect(isProtectedPage(path), path).toBe(true);
    }
    for (const path of [
      "/login",
      "/forgot-password",
      "/reset-password",
      "/api/settings/logo",
      "/settingsx",
    ]) {
      expect(isProtectedPage(path), path).toBe(false);
    }
  });

  it("sends a guest on a protected page to /login and back afterwards", () => {
    expect(proxyAnswer(at("/settings/company"), false, recordPaths)).toEqual({
      kind: "login",
      location: "/login?next=%2Fsettings%2Fcompany",
    });
    expect(proxyAnswer(at("/settings/users", "?q=ana"), false, recordPaths)).toEqual({
      kind: "login",
      location: "/login?next=%2Fsettings%2Fusers%3Fq%3Dana",
    });
    expect(proxyAnswer(at("/"), false, recordPaths)).toEqual({ kind: "login", location: "/login" });
    // A malformed record id of a guest: the sign-in first, nothing about the record.
    expect(proxyAnswer(at("/settings/users/nope"), false, recordPaths).kind).toBe("login");
  });

  it("answers 404 for a record URL whose id is not a uuid", () => {
    for (const path of [
      "/settings/users/nope",
      "/settings/users/123",
      "/settings/users/%E0%A4%A",
    ]) {
      expect(isMalformedRecordPath(path, recordPaths), path).toBe(true);
      expect(proxyAnswer(at(path), true, recordPaths)).toEqual({ kind: "not_found" });
    }
  });

  it("lets everything else through", () => {
    for (const path of [
      `/settings/users/${id}`,
      `/settings/users/${id.toUpperCase()}`,
      "/settings/users",
      "/settings/users/",
      "/settings/users/a/b",
      "/settings/company",
    ]) {
      expect(proxyAnswer(at(path), true, recordPaths), path).toEqual({ kind: "next" });
    }
    expect(proxyAnswer(at("/login"), false, recordPaths)).toEqual({ kind: "next" });
  });
});
