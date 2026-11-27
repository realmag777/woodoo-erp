import { describe, expect, it } from "vitest";

import {
  contentSecurityPolicy,
  createNonce,
  FILE_RESPONSE_POLICY,
  runtimeMode,
  servesUploadedFiles,
  staticSecurityHeaders,
} from "@/core/security/headers";

// DIRECTRICES 14.7. The e2e suite (e2e/security-headers.spec.ts) checks real responses.

function directives(csp: string): Map<string, string> {
  return new Map(
    csp.split(";").map((part) => {
      const [name = "", ...sources] = part.trim().split(/\s+/);
      return [name, sources.join(" ")];
    }),
  );
}

describe("createNonce", () => {
  it("returns 128 random bits in base64, different every time", () => {
    const nonces = new Set(Array.from({ length: 100 }, () => createNonce()));

    expect(nonces.size).toBe(100);
    for (const nonce of nonces) {
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    }
  });
});

describe("contentSecurityPolicy", () => {
  it("is strict in production: nonce + strict-dynamic, no unsafe script sources", () => {
    const csp = directives(contentSecurityPolicy("abc123", "production"));

    expect(csp.get("script-src")).toBe("'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp.get("style-src")).toBe("'self' 'nonce-abc123'");
    expect(csp.get("object-src")).toBe("'none'");
    expect(csp.get("base-uri")).toBe("'self'");
    expect(csp.get("frame-ancestors")).toBe("'none'");
    expect(csp.get("form-action")).toBe("'self'");
    expect(csp.get("default-src")).toBe("'self'");
  });

  it("relaxes only what the dev server needs", () => {
    const dev = directives(contentSecurityPolicy("abc123", "development"));

    expect(dev.get("script-src")).toBe("'self' 'nonce-abc123' 'strict-dynamic' 'unsafe-eval'");
    expect(dev.get("style-src")).toBe("'self' 'unsafe-inline'");
    expect(dev.get("object-src")).toBe("'none'");
    expect(dev.get("frame-ancestors")).toBe("'none'");
  });

  it("never allows inline scripts", () => {
    for (const mode of ["development", "production", "test"] as const) {
      expect(directives(contentSecurityPolicy("n", mode)).get("script-src")).not.toContain(
        "'unsafe-inline'",
      );
    }
  });
});

describe("staticSecurityHeaders", () => {
  const asObject = (mode: Parameters<typeof staticSecurityHeaders>[0]) =>
    Object.fromEntries(staticSecurityHeaders(mode).map(({ key, value }) => [key, value]));

  it("sends HSTS only in production", () => {
    expect(asObject("production")["Strict-Transport-Security"]).toMatch(/^max-age=\d{8,}/);
    expect(asObject("development")).not.toHaveProperty("Strict-Transport-Security");
    expect(asObject("test")).not.toHaveProperty("Strict-Transport-Security");
  });

  it("always sends the other headers", () => {
    for (const mode of ["development", "production", "test"] as const) {
      expect(asObject(mode)).toMatchObject({
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "X-Frame-Options": "DENY",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      });
    }
  });
});

describe("routes that serve uploaded files", () => {
  it("get the sandboxed policy that lets nothing load", () => {
    expect(directives(FILE_RESPONSE_POLICY)).toEqual(
      new Map([
        ["default-src", "'none'"],
        ["sandbox", ""],
      ]),
    );
    expect(servesUploadedFiles("/api/images/inventory.product/x/image_path")).toBe(true);
    expect(servesUploadedFiles("/api/settings/logo")).toBe(true);
    expect(servesUploadedFiles("/api/documents/sales/order/x")).toBe(true);
    for (const path of [
      "/api/images",
      "/api/documents",
      "/inventory/products",
      "/api/settings/logo/x",
      "/",
    ]) {
      expect(servesUploadedFiles(path), path).toBe(false);
    }
  });
});

describe("runtimeMode", () => {
  it("treats anything unknown as development", () => {
    expect(runtimeMode("production")).toBe("production");
    expect(runtimeMode("test")).toBe("test");
    expect(runtimeMode(undefined)).toBe("development");
    expect(runtimeMode("staging")).toBe("development");
  });
});
