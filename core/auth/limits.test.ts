import { describe, expect, it } from "vitest";

import { authLimits, resetConfirmBuckets, resetRequestBuckets, signInBuckets } from "./limits";

describe("auth rate limits (brief 2.2b, DIRECTRICES 14.3)", () => {
  it("sign-in: 5 per 5 min per (e-mail, IP), 20 per 5 min per IP, 10 per 15 min per e-mail", () => {
    expect(signInBuckets("ana@woodoo.test", "203.0.113.7")).toEqual([
      {
        bucket: "auth:signin:email-ip:ana@woodoo.test|203.0.113.7",
        limit: { max: 5, windowSeconds: 300 },
      },
      { bucket: "auth:signin:ip:203.0.113.7", limit: { max: 20, windowSeconds: 300 } },
      // Independent of the IP: rotating X-Forwarded-For cannot lift it.
      { bucket: "auth:signin:email:ana@woodoo.test", limit: { max: 10, windowSeconds: 900 } },
    ]);
  });

  it("password reset request: 3 per 15 min per e-mail and 10 per 15 min per IP", () => {
    expect(resetRequestBuckets("ana@woodoo.test", "203.0.113.7")).toEqual([
      { bucket: "auth:reset:email:ana@woodoo.test", limit: { max: 3, windowSeconds: 900 } },
      { bucket: "auth:reset:ip:203.0.113.7", limit: { max: 10, windowSeconds: 900 } },
    ]);
  });

  it("new password from the link: 10 per 15 min per IP", () => {
    expect(resetConfirmBuckets("203.0.113.7")).toEqual([
      { bucket: "auth:reset-confirm:ip:203.0.113.7", limit: { max: 10, windowSeconds: 900 } },
    ]);
  });

  it("keeps every bucket name within the limiter's 500 characters", () => {
    const email = `${"a".repeat(244)}@woodoo.es`;
    const ip = "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff";
    for (const { bucket } of [...signInBuckets(email, ip), ...resetRequestBuckets(email, ip)]) {
      expect(bucket.length).toBeLessThanOrEqual(500);
    }
    expect(Object.keys(authLimits)).toHaveLength(6);
  });
});
