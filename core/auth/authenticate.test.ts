import { describe, expect, it, vi } from "vitest";

import { authenticate, type AuthenticateDeps, type SessionRecord } from "./authenticate";

const userId = "00000000-0000-4000-8000-000000000001";
const sessionId = "00000000-0000-4000-8000-0000000000aa";
const now = Date.parse("2026-11-24T12:00:00Z");

const claims = (overrides: Record<string, unknown> = {}) => ({
  sub: userId,
  session_id: sessionId,
  exp: now / 1000 + 600,
  role: "authenticated",
  aud: "authenticated",
  email: "ana@woodoo.test",
  ...overrides,
});

const session = (overrides: Partial<SessionRecord> = {}): SessionRecord => ({
  userId,
  email: "ana@woodoo.test",
  displayName: "Ana García",
  role: "sales",
  locale: "es",
  isActive: true,
  notAfter: null,
  ...overrides,
});

function deps(over: Partial<AuthenticateDeps> = {}): AuthenticateDeps {
  return {
    readClaims: async () => claims(),
    lookupSession: async () => session(),
    now: () => now,
    ...over,
  };
}

describe("authenticate", () => {
  it("accepts a valid token of an existing session of an active user", async () => {
    const lookupSession = vi.fn(async () => session());
    const result = await authenticate(deps({ lookupSession }));

    expect(result).toEqual({
      ok: true,
      context: {
        actor: { kind: "human", userId },
        user: {
          id: userId,
          sessionId,
          email: "ana@woodoo.test",
          displayName: "Ana García",
          role: "sales",
          locale: "es",
        },
      },
    });
    expect(lookupSession).toHaveBeenCalledWith(sessionId, userId);
  });

  it("refuses a request without a (verified) token", async () => {
    expect(await authenticate(deps({ readClaims: async () => null }))).toEqual({
      ok: false,
      reason: "no-session",
    });
  });

  it("refuses an expired token, even if the session still exists", async () => {
    const lookupSession = vi.fn(async () => session());
    const result = await authenticate(
      deps({ readClaims: async () => claims({ exp: now / 1000 }), lookupSession }),
    );
    expect(result).toEqual({ ok: false, reason: "expired" });
    expect(lookupSession).not.toHaveBeenCalled();
  });

  it("refuses a token whose session no longer exists (signed out)", async () => {
    expect(await authenticate(deps({ lookupSession: async () => null }))).toEqual({
      ok: false,
      reason: "session-ended",
    });
  });

  it("refuses a session past its time box", async () => {
    const result = await authenticate(
      deps({ lookupSession: async () => session({ notAfter: new Date(now - 1) }) }),
    );
    expect(result).toEqual({ ok: false, reason: "session-ended" });
  });

  it("refuses a session that belongs to another user", async () => {
    const other = "00000000-0000-4000-8000-000000000002";
    const result = await authenticate(
      deps({ lookupSession: async () => session({ userId: other }) }),
    );
    expect(result).toEqual({ ok: false, reason: "session-ended" });
  });

  it.each([
    ["inactive profile", { isActive: false }],
    ["no profile", { isActive: false, role: null, displayName: null }],
    ["unknown role", { role: "superuser" }],
  ])("refuses a user with %s", async (_name, overrides) => {
    const result = await authenticate(deps({ lookupSession: async () => session(overrides) }));
    expect(result).toEqual({ ok: false, reason: "inactive" });
  });

  it.each([
    ["no session id", { session_id: undefined }],
    ["a subject that is not a uuid", { sub: "admin" }],
    ["a non-authenticated role", { role: "service_role" }],
    ["no expiry", { exp: undefined }],
  ])("refuses claims with %s", async (_name, overrides) => {
    const result = await authenticate(deps({ readClaims: async () => claims(overrides) }));
    expect(result).toEqual({ ok: false, reason: "invalid-token" });
  });

  it("falls back to the e-mail when the profile has no display name", async () => {
    const result = await authenticate(
      deps({ lookupSession: async () => session({ displayName: "  " }) }),
    );
    expect(result.ok && result.context.user.displayName).toBe("ana@woodoo.test");
  });
});
