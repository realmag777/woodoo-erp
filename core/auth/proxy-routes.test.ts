// Early answers of proxy.ts (DIRECTRICES 14.3): deny by default — every page outside the public
// list sends a guest to sign in, look-alikes and tricks included — and the 404 of a malformed
// record URL for signed-in people.
import { describe, expect, it } from "vitest";

import {
  isMalformedRecordPath,
  isProtectedPage,
  isPublicPath,
  normalisedPath,
  proxyAnswer,
  publicPages,
} from "./proxy-routes";

const recordPaths = ["/settings/users"];
const id = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
const at = (pathname: string, search = "") => ({ pathname, search });

describe("deny by default", () => {
  it("lets guests open the sign-in pages, /api and the framework's files", () => {
    for (const path of [
      ...publicPages,
      "/api",
      "/api/settings/logo",
      "/api/models/core.user/schema",
      "/api/mcp",
      "/api/v1/crm/contacts",
      "/api/docs",
      "/_next/webpack-hmr",
      "/_next/static/chunks/a.js",
      "/__nextjs_original-stack-frames",
      // Dot segments are resolved first: this is /login.
      "/settings/../login",
    ]) {
      expect(isPublicPath(path), path).toBe(true);
      expect(isProtectedPage(path), path).toBe(false);
    }
  });

  it("protects every other path: known, module-like, nested, unknown", () => {
    for (const path of [
      "/",
      "/settings",
      "/settings/company",
      "/settings/users/x",
      "/crm",
      "/crm/contacts",
      "/crm/contacts/123/edit",
      "/foo/bar",
      "/dashboard",
      "/this-page-does-not-exist",
    ]) {
      expect(isProtectedPage(path), path).toBe(true);
    }
  });

  it("does not take a look-alike for a public path", () => {
    for (const path of [
      "/loginx",
      "/login/x",
      "/login/",
      "/LOGIN",
      "/Login",
      "/forgot-passwordx",
      "/reset-password/../settings",
      "/login/../settings",
      "/login/%2e%2e/settings",
      "/api/../settings",
      "/apix",
      "/apix/settings",
      "/API/settings",
      "/api%2Fsettings",
      "/login%2F..%2Fsettings",
      "/_nextx",
      "/__nextjs",
      "//login",
      "/\\login",
      "login",
      "",
    ]) {
      expect(isPublicPath(path), path).toBe(false);
      expect(isProtectedPage(path), path).toBe(true);
    }
  });

  it("normalises like the URL parser and refuses what is not an on-site path", () => {
    expect(normalisedPath("/login/../settings")).toBe("/settings");
    expect(normalisedPath("/a/./b/")).toBe("/a/b/");
    expect(normalisedPath("/a%2Fb")).toBe("/a%2Fb");
    for (const path of ["//evil.test", "/\\evil.test", "evil", "", "http://evil.test/login"]) {
      expect(normalisedPath(path), path).toBeNull();
    }
  });

  it("sends a guest on any protected page to /login and back afterwards", () => {
    expect(proxyAnswer(at("/settings/company"), false, recordPaths)).toEqual({
      kind: "login",
      location: "/login?next=%2Fsettings%2Fcompany",
    });
    expect(proxyAnswer(at("/settings/users", "?q=ana"), false, recordPaths)).toEqual({
      kind: "login",
      location: "/login?next=%2Fsettings%2Fusers%3Fq%3Dana",
    });
    expect(proxyAnswer(at("/crm/contacts"), false, recordPaths)).toEqual({
      kind: "login",
      location: "/login?next=%2Fcrm%2Fcontacts",
    });
    expect(proxyAnswer(at("/foo/bar", "?x=1"), false, recordPaths)).toEqual({
      kind: "login",
      location: "/login?next=%2Ffoo%2Fbar%3Fx%3D1",
    });
    expect(proxyAnswer(at("/"), false, recordPaths)).toEqual({ kind: "login", location: "/login" });
    // The next value is normalised and never an auth page or another host.
    expect(proxyAnswer(at("/login/../settings"), false, recordPaths)).toEqual({
      kind: "login",
      location: "/login?next=%2Fsettings",
    });
    expect(proxyAnswer(at("/login/"), false, recordPaths)).toEqual({
      kind: "login",
      location: "/login",
    });
    expect(proxyAnswer(at("/.//evil.test"), false, recordPaths)).toEqual({
      kind: "login",
      location: "/login",
    });
    // A malformed record id of a guest: the sign-in first, nothing about the record.
    expect(proxyAnswer(at("/settings/users/nope"), false, recordPaths).kind).toBe("login");
  });

  it("lets a guest through to the public pages and /api (which answer for themselves)", () => {
    expect(proxyAnswer(at("/login", "?next=%2Fsettings"), false, recordPaths)).toEqual({
      kind: "next",
    });
    expect(
      proxyAnswer(at("/reset-password", "?type=recovery&token_hash=x"), false, recordPaths),
    ).toEqual({ kind: "next" });
    expect(proxyAnswer(at("/api/settings/logo"), false, recordPaths)).toEqual({ kind: "next" });
  });
});

describe("malformed record URLs", () => {
  it("answer 404 to signed-in people for a record id that is not a uuid", () => {
    for (const path of [
      "/settings/users/nope",
      "/settings/users/123",
      "/settings/users/%E0%A4%A",
    ]) {
      expect(isMalformedRecordPath(path, recordPaths), path).toBe(true);
      expect(proxyAnswer(at(path), true, recordPaths)).toEqual({ kind: "not_found" });
    }
  });

  it("let everything else through for signed-in people, unknown paths included", () => {
    for (const path of [
      `/settings/users/${id}`,
      `/settings/users/${id.toUpperCase()}`,
      "/settings/users",
      "/settings/users/",
      "/settings/users/a/b",
      "/settings/company",
      "/this-page-does-not-exist",
      "/crm/contacts",
    ]) {
      expect(proxyAnswer(at(path), true, recordPaths), path).toEqual({ kind: "next" });
    }
  });
});
