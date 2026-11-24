import { describe, expect, it } from "vitest";

import { clientIp, isSameOrigin, requestOrigin } from "./request";

const headers = (values: Record<string, string>) => new Headers(values);

describe("isSameOrigin", () => {
  it("accepts an Origin matching the host", () => {
    expect(isSameOrigin(headers({ origin: "http://127.0.0.1:3300", host: "127.0.0.1:3300" }))).toBe(
      true,
    );
  });

  it("uses X-Forwarded-Host before Host, like Next.js", () => {
    const h = headers({
      origin: "https://woodoo.example",
      host: "internal:3000",
      "x-forwarded-host": "woodoo.example",
    });
    expect(isSameOrigin(h)).toBe(true);
  });

  it.each([
    [{ host: "127.0.0.1:3300" }],
    [{ origin: "null", host: "127.0.0.1:3300" }],
    [{ origin: "http://evil.test", host: "127.0.0.1:3300" }],
    [{ origin: "http://127.0.0.1:3301", host: "127.0.0.1:3300" }],
    [{ origin: "http://127.0.0.1.evil.test", host: "127.0.0.1" }],
    [{ origin: "file://127.0.0.1", host: "127.0.0.1" }],
    [{ origin: "http://127.0.0.1:3300" }],
  ])("refuses %j", (values) => {
    expect(isSameOrigin(headers(values))).toBe(false);
  });

  it("gives the origin only for same-origin requests", () => {
    expect(
      requestOrigin(headers({ origin: "http://127.0.0.1:3300", host: "127.0.0.1:3300" })),
    ).toBe("http://127.0.0.1:3300");
    expect(requestOrigin(headers({ origin: "http://evil.test", host: "127.0.0.1:3300" }))).toBe(
      null,
    );
  });
});

describe("clientIp", () => {
  it.each([
    [{ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }, "203.0.113.7"],
    [{ "x-forwarded-for": "::ffff:127.0.0.1" }, "127.0.0.1"],
    [{ "x-forwarded-for": "2001:DB8::1" }, "2001:db8::1"],
    [{ "x-real-ip": "198.51.100.2" }, "198.51.100.2"],
    [{ "x-forwarded-for": "not-an-ip" }, "unknown"],
    [{ "x-forwarded-for": "1.2.3.4:5678" }, "unknown"],
    [{}, "unknown"],
  ])("%j → %s", (values, expected) => {
    expect(clientIp(headers(values))).toBe(expected);
  });
});
