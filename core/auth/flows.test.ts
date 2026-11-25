import { describe, expect, it, vi } from "vitest";

import type { SessionRecord } from "./authenticate";
import {
  forgotPasswordFlow,
  noticePaths,
  refusalFloorMs,
  refusalJitterMs,
  resetPasswordFlow,
  signInFlow,
  signOutFlow,
  type AuthGateway,
  type FlowDeps,
  type GatewayResult,
} from "./flows";
import type { BucketHit } from "./limits";

const userId = "00000000-0000-4000-8000-000000000001";
const sessionId = "00000000-0000-4000-8000-0000000000aa";
const now = Date.parse("2026-11-24T12:00:00Z");
const facts = { ip: "203.0.113.7", origin: "http://127.0.0.1:3300" };
// Not a real credential: a value the fake gateway accepts.
const typed = "una-clave-cualquiera";
const strong = "Nueva-clave-2027";
const linkHash = "0123456789abcdef0123456789abcdef";
const tooShort = "corta1";

const ok: GatewayResult = { ok: true };
const fail = (code: string | null, status: number | null = 400): GatewayResult => ({
  ok: false,
  code,
  status,
});

function gateway(over: Partial<AuthGateway> = {}): AuthGateway {
  return {
    signInWithPassword: vi.fn(async () => ({
      ok: true as const,
      claims: { sub: userId, session_id: sessionId, exp: now / 1000 + 600, role: "authenticated" },
    })),
    signOut: vi.fn(async () => {}),
    requestPasswordReset: vi.fn(async () => ok),
    verifyRecovery: vi.fn(async () => ok),
    updatePassword: vi.fn(async () => ok),
    ...over,
  };
}

const activeSession: SessionRecord = {
  userId,
  email: "ana@woodoo.test",
  displayName: "Ana",
  role: "admin",
  locale: "es",
  isActive: true,
  notAfter: null,
};

function deps(over: Partial<FlowDeps> = {}) {
  const hits: BucketHit[] = [];
  const base: FlowDeps = {
    auth: gateway(),
    hit: vi.fn(async (bucket: BucketHit) => {
      hits.push(bucket);
      return true;
    }),
    lookupSession: vi.fn(async () => activeSession),
    now: () => now,
    sleep: vi.fn(async () => {}),
    random: () => 0,
    log: { info: vi.fn(), warn: vi.fn() },
    ...over,
  };
  return { deps: base, hits };
}

const overLimit = async () => false;

describe("signInFlow", () => {
  it("signs in and goes to a safe next path", async () => {
    const { deps: d, hits } = deps();
    const outcome = await signInFlow(
      { email: " Ana@WooDoo.test ", password: typed, next: "/contacts?page=2" },
      facts,
      d,
    );
    expect(outcome).toEqual({ kind: "redirect", to: "/contacts?page=2" });
    expect(d.auth.signInWithPassword).toHaveBeenCalledWith("ana@woodoo.test", typed);
    expect(hits.map((h) => h.bucket)).toEqual([
      "auth:signin:email-ip:ana@woodoo.test|203.0.113.7",
      "auth:signin:ip:203.0.113.7",
      "auth:signin:email:ana@woodoo.test",
    ]);
  });

  it.each([["https://evil.test"], ["//evil.test"], ["/\\evil.test"], [undefined]])(
    "never redirects off-site (next = %j)",
    async (next) => {
      const { deps: d } = deps();
      const outcome = await signInFlow(
        { email: "ana@woodoo.test", password: typed, next },
        facts,
        d,
      );
      expect(outcome).toEqual({ kind: "redirect", to: "/" });
    },
  );

  it("returns field errors without calling Supabase Auth or counting a hit", async () => {
    const { deps: d, hits } = deps();
    const outcome = await signInFlow({ email: "nope", password: "" }, facts, d);
    expect(outcome).toEqual({
      kind: "state",
      state: {
        status: "error",
        fieldErrors: { email: ["emailInvalid"], password: ["passwordRequired"] },
        email: "nope",
      },
    });
    expect(d.auth.signInWithPassword).not.toHaveBeenCalled();
    expect(hits).toEqual([]);
  });

  it("refuses with the rate-limit message before calling Supabase Auth", async () => {
    const { deps: d } = deps({ hit: overLimit });
    const outcome = await signInFlow({ email: "ana@woodoo.test", password: typed }, facts, d);
    expect(outcome).toEqual({
      kind: "state",
      state: { status: "error", formError: "rateLimited", email: "ana@woodoo.test" },
    });
    expect(d.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("counts both buckets even when the first is over its limit", async () => {
    const hit = vi.fn(async (bucket: BucketHit) => !bucket.bucket.includes("email-ip"));
    const { deps: d } = deps({ hit });
    await signInFlow({ email: "ana@woodoo.test", password: typed }, facts, d);
    expect(hit).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["wrong password", fail("invalid_credentials")],
    ["unknown e-mail", fail("invalid_credentials")],
    ["unconfirmed e-mail", fail("email_not_confirmed")],
    ["banned user", fail("user_banned")],
    ["Auth server down", fail(null, null)],
  ])("gives the same generic answer for: %s", async (_case, result) => {
    const { deps: d } = deps({
      auth: gateway({ signInWithPassword: vi.fn(async () => result) }),
    });
    const outcome = await signInFlow({ email: "ana@woodoo.test", password: typed }, facts, d);
    expect(outcome).toEqual({
      kind: "state",
      state: { status: "error", formError: "invalidCredentials", email: "ana@woodoo.test" },
    });
  });

  it("maps the Auth server's own rate limit to the rate-limit message", async () => {
    const { deps: d } = deps({
      auth: gateway({
        signInWithPassword: vi.fn(async () => fail("over_request_rate_limit", 429)),
      }),
    });
    const outcome = await signInFlow({ email: "ana@woodoo.test", password: typed }, facts, d);
    expect(outcome.kind === "state" && outcome.state.formError).toBe("rateLimited");
  });

  it("signs a deactivated user straight out with the generic answer", async () => {
    const { deps: d } = deps({
      lookupSession: vi.fn(async () => ({ ...activeSession, isActive: false })),
    });
    const outcome = await signInFlow({ email: "ana@woodoo.test", password: typed }, facts, d);
    expect(outcome.kind === "state" && outcome.state.formError).toBe("invalidCredentials");
    expect(d.auth.signOut).toHaveBeenCalledWith("local");
  });

  it("never logs the e-mail or the password", async () => {
    const { deps: d } = deps({
      auth: gateway({ signInWithPassword: vi.fn(async () => fail("invalid_credentials")) }),
    });
    await signInFlow({ email: "ana@woodoo.test", password: typed }, facts, d);
    const logged = JSON.stringify([
      vi.mocked(d.log.info).mock.calls,
      vi.mocked(d.log.warn).mock.calls,
    ]);
    expect(logged).not.toContain("ana@woodoo.test");
    expect(logged).not.toContain(typed);
  });
});

describe("signInFlow timing", () => {
  function clocked(authMs: number, random = 0) {
    let clock = now;
    const sleep = vi.fn(async (ms: number) => {
      clock += ms;
    });
    const auth = gateway({
      signInWithPassword: vi.fn(async () => {
        clock += authMs;
        return fail("invalid_credentials");
      }),
    });
    const { deps: d } = deps({ auth, now: () => clock, sleep, random: () => random });
    return { d, sleep, elapsed: () => clock - now };
  }

  it.each([
    ["an unknown e-mail (fast)", 110],
    ["an existing account (password hash checked)", 150],
    ["a slow Auth server", 380],
  ])("answers a refusal for %s after the same fixed time", async (_case, authMs) => {
    const { d, elapsed } = clocked(authMs);
    await signInFlow({ email: "ana@woodoo.test", password: typed }, facts, d);
    expect(elapsed()).toBe(refusalFloorMs);
  });

  it("pads validation and rate-limit refusals too", async () => {
    const { d, elapsed } = clocked(0);
    await signInFlow({ email: "nope", password: "" }, facts, d);
    expect(elapsed()).toBe(refusalFloorMs);

    const limited = clocked(0);
    const { deps: d2 } = deps({ now: limited.d.now, sleep: limited.d.sleep, hit: overLimit });
    await signInFlow({ email: "ana@woodoo.test", password: typed }, facts, d2);
    expect(limited.elapsed()).toBe(refusalFloorMs);
  });

  it("adds up to the jitter on top of the floor", async () => {
    const { d, elapsed } = clocked(120, 0.999);
    await signInFlow({ email: "ana@woodoo.test", password: typed }, facts, d);
    expect(elapsed()).toBe(refusalFloorMs + refusalJitterMs - 1);
  });

  it("does not wait when the refusal already took longer than the floor", async () => {
    const { d, sleep, elapsed } = clocked(refusalFloorMs + refusalJitterMs + 50);
    await signInFlow({ email: "ana@woodoo.test", password: typed }, facts, d);
    expect(sleep).not.toHaveBeenCalled();
    expect(elapsed()).toBe(refusalFloorMs + refusalJitterMs + 50);
  });

  it("does not delay a successful sign-in", async () => {
    let clock = now;
    const sleep = vi.fn(async () => {});
    const { deps: d } = deps({ now: () => clock, sleep });
    clock += 1;
    const outcome = await signInFlow({ email: "ana@woodoo.test", password: typed }, facts, d);
    expect(outcome.kind).toBe("redirect");
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe("forgotPasswordFlow", () => {
  it("asks Supabase Auth for the e-mail with our reset page as the link target", async () => {
    const { deps: d, hits } = deps();
    const outcome = await forgotPasswordFlow({ email: "Ana@WooDoo.test" }, facts, d);
    expect(outcome).toEqual({ kind: "state", state: { status: "sent" } });
    expect(d.auth.requestPasswordReset).toHaveBeenCalledWith(
      "ana@woodoo.test",
      "http://127.0.0.1:3300/reset-password",
    );
    expect(hits.map((h) => h.bucket)).toEqual([
      "auth:reset:email:ana@woodoo.test",
      "auth:reset:ip:203.0.113.7",
    ]);
  });

  it("answers the same when Supabase Auth fails, so accounts cannot be told apart", async () => {
    const { deps: d } = deps({
      auth: gateway({ requestPasswordReset: vi.fn(async () => fail("unexpected_failure", 500)) }),
    });
    expect(await forgotPasswordFlow({ email: "nadie@woodoo.test" }, facts, d)).toEqual({
      kind: "state",
      state: { status: "sent" },
    });
  });

  it.each([
    ["over_email_send_rate_limit", 429],
    ["over_request_rate_limit", 429],
  ])("answers Supabase Auth's own %s like a success, logging no address", async (code, status) => {
    const { deps: d } = deps({
      auth: gateway({ requestPasswordReset: vi.fn(async () => fail(code, status)) }),
    });
    expect(await forgotPasswordFlow({ email: "ana@woodoo.test" }, facts, d)).toEqual({
      kind: "state",
      state: { status: "sent" },
    });
    expect(d.log.warn).toHaveBeenCalledWith("password reset e-mail failed", {
      reason: code,
      status,
    });
    expect(JSON.stringify(vi.mocked(d.log.warn).mock.calls)).not.toContain("ana@woodoo.test");
  });

  it("refuses over the limit without sending", async () => {
    const { deps: d } = deps({ hit: overLimit });
    const outcome = await forgotPasswordFlow({ email: "ana@woodoo.test" }, facts, d);
    expect(outcome.kind === "state" && outcome.state.formError).toBe("rateLimited");
    expect(d.auth.requestPasswordReset).not.toHaveBeenCalled();
  });

  it("validates the e-mail first", async () => {
    const { deps: d } = deps();
    const outcome = await forgotPasswordFlow({ email: "" }, facts, d);
    expect(outcome).toEqual({
      kind: "state",
      state: { status: "error", fieldErrors: { email: ["emailRequired"] }, email: "" },
    });
  });

  it("sends no link target when the origin is unknown", async () => {
    const { deps: d } = deps();
    await forgotPasswordFlow({ email: "ana@woodoo.test" }, { ip: "unknown", origin: null }, d);
    expect(d.auth.requestPasswordReset).toHaveBeenCalledWith("ana@woodoo.test", null);
  });
});

describe("resetPasswordFlow", () => {
  const input = { tokenHash: linkHash, password: strong, confirm: strong };

  it("verifies the link, sets the password, ends every session and goes to sign-in", async () => {
    const { deps: d, hits } = deps();
    const outcome = await resetPasswordFlow(input, facts, d);
    expect(outcome).toEqual({ kind: "redirect", to: noticePaths.resetDone });
    expect(d.auth.verifyRecovery).toHaveBeenCalledWith(linkHash, "recovery");
    expect(d.auth.updatePassword).toHaveBeenCalledWith(strong);
    expect(d.auth.signOut).toHaveBeenCalledWith("global");
    expect(hits.map((h) => h.bucket)).toEqual(["auth:reset-confirm:ip:203.0.113.7"]);
  });

  it("refuses an expired or used link", async () => {
    const { deps: d } = deps({
      auth: gateway({ verifyRecovery: vi.fn(async () => fail("otp_expired", 403)) }),
    });
    const outcome = await resetPasswordFlow(input, facts, d);
    expect(outcome).toEqual({
      kind: "state",
      state: { status: "error", formError: "linkInvalid" },
    });
    expect(d.auth.updatePassword).not.toHaveBeenCalled();
  });

  it("verifies a password-setup link as an invite (a user an administrator created)", async () => {
    const { deps: d } = deps();
    const outcome = await resetPasswordFlow({ ...input, kind: "invite" }, facts, d);
    expect(outcome).toEqual({ kind: "redirect", to: noticePaths.resetDone });
    expect(d.auth.verifyRecovery).toHaveBeenCalledWith(linkHash, "invite");
  });

  it("refuses an unknown link type as an invalid link", async () => {
    const { deps: d } = deps();
    const outcome = await resetPasswordFlow({ ...input, kind: "signup" }, facts, d);
    expect(outcome.kind === "state" && outcome.state.formError).toBe("linkInvalid");
    expect(d.auth.verifyRecovery).not.toHaveBeenCalled();
  });

  it("refuses a malformed token as an invalid link", async () => {
    const { deps: d } = deps();
    const outcome = await resetPasswordFlow({ ...input, tokenHash: "x y" }, facts, d);
    expect(outcome.kind === "state" && outcome.state.formError).toBe("linkInvalid");
    expect(d.auth.verifyRecovery).not.toHaveBeenCalled();
  });

  it("checks the password policy and the confirmation before anything else", async () => {
    const { deps: d, hits } = deps();
    const outcome = await resetPasswordFlow(
      { tokenHash: linkHash, password: tooShort, confirm: "otra" },
      facts,
      d,
    );
    expect(outcome).toEqual({
      kind: "state",
      state: {
        status: "error",
        fieldErrors: { password: ["passwordTooShort"], confirm: ["passwordMismatch"] },
      },
    });
    expect(hits).toEqual([]);
  });

  it.each([
    ["same_password", "resetSameAsOld"],
    ["weak_password", "resetFailed"],
    ["unexpected_failure", "resetFailed"],
  ])(
    "after the token is spent, maps %s to a new-link state and ends the session",
    async (code, key) => {
      const { deps: d } = deps({
        auth: gateway({ updatePassword: vi.fn(async () => fail(code, 422)) }),
      });
      const outcome = await resetPasswordFlow(input, facts, d);
      expect(outcome.kind === "state" && outcome.state.formError).toBe(key);
      expect(d.auth.signOut).toHaveBeenCalledWith("local");
    },
  );

  it("refuses over the limit before touching the link", async () => {
    const { deps: d } = deps({ hit: overLimit });
    const outcome = await resetPasswordFlow(input, facts, d);
    expect(outcome.kind === "state" && outcome.state.formError).toBe("rateLimited");
    expect(d.auth.verifyRecovery).not.toHaveBeenCalled();
  });
});

describe("signOutFlow", () => {
  it("ends this session and goes to sign-in with a notice", async () => {
    const { deps: d } = deps();
    expect(await signOutFlow(d)).toEqual({ kind: "redirect", to: noticePaths.signedOut });
    expect(d.auth.signOut).toHaveBeenCalledWith("local");
  });
});
