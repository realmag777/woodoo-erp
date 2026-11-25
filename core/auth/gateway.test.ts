// The Supabase Auth gateway over a fake client: what each Supabase answer becomes for the flows.
// The real round trip against the local Auth server is in tests/integration/auth-supabase.test.ts.
import { randomUUID } from "node:crypto";

import { AuthApiError, type SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createAuthClient = vi.hoisted(() => vi.fn());
vi.mock("./supabase", () => ({ createAuthClient }));

import { createGateway, supabaseGateway } from "./gateway";

const claims = { sub: "u1", session_id: "s1", exp: 1, role: "authenticated" };
// Generated per run: the fake client never checks it, the gateway must pass it on unchanged.
const session = { access_token: randomUUID() };

function fakeClient() {
  const auth = {
    signInWithPassword: vi.fn(async () => ({ data: { session }, error: null as unknown })),
    getClaims: vi.fn(async () => ({ data: { claims } as unknown, error: null as unknown })),
    signOut: vi.fn(async () => ({ error: null as unknown })),
    resetPasswordForEmail: vi.fn(async () => ({ data: {}, error: null as unknown })),
    verifyOtp: vi.fn(async () => ({ data: { session } as unknown, error: null as unknown })),
    updateUser: vi.fn(async () => ({ data: {}, error: null as unknown })),
  };
  // Only the auth methods the gateway calls exist on the fake.
  return { auth, client: { auth } as unknown as SupabaseClient };
}

const apiError = (status: number, code: string) => new AuthApiError("server text", status, code);

describe("supabaseGateway", () => {
  let fake: ReturnType<typeof fakeClient>;
  beforeEach(() => {
    fake = fakeClient();
  });

  describe("signInWithPassword", () => {
    it("returns the verified claims of the new access token", async () => {
      const result = await supabaseGateway(fake.client).signInWithPassword("a@b.test", "x");
      expect(result).toEqual({ ok: true, claims });
      expect(fake.auth.signInWithPassword).toHaveBeenCalledWith({
        email: "a@b.test",
        password: "x",
      });
      expect(fake.auth.getClaims).toHaveBeenCalledWith(session.access_token);
    });

    it("reduces an Auth error to its code and status, never its message", async () => {
      fake.auth.signInWithPassword.mockResolvedValueOnce({
        data: { session: null as never },
        error: apiError(400, "invalid_credentials"),
      });
      const result = await supabaseGateway(fake.client).signInWithPassword("a@b.test", "x");
      expect(result).toEqual({ ok: false, code: "invalid_credentials", status: 400 });
      expect(JSON.stringify(result)).not.toContain("server text");
      expect(fake.auth.getClaims).not.toHaveBeenCalled();
    });

    it("fails without a session even when Supabase reports no error", async () => {
      fake.auth.signInWithPassword.mockResolvedValueOnce({
        data: { session: null as never },
        error: null,
      });
      expect(await supabaseGateway(fake.client).signInWithPassword("a@b.test", "x")).toEqual({
        ok: false,
        code: null,
        status: null,
      });
    });

    it("fails when the new token does not verify", async () => {
      fake.auth.getClaims.mockResolvedValueOnce({ data: null, error: apiError(401, "bad_jwt") });
      expect(await supabaseGateway(fake.client).signInWithPassword("a@b.test", "x")).toEqual({
        ok: false,
        code: "bad_jwt",
        status: 401,
      });
    });

    it("fails when verification returns no claims and no error", async () => {
      fake.auth.getClaims.mockResolvedValueOnce({ data: null, error: null });
      expect(await supabaseGateway(fake.client).signInWithPassword("a@b.test", "x")).toEqual({
        ok: false,
        code: null,
        status: null,
      });
    });
  });

  describe("signOut", () => {
    it("passes the scope through", async () => {
      await supabaseGateway(fake.client).signOut("global");
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
    });

    it.each([401, 404])("tolerates a session that is already gone (%i)", async (status) => {
      fake.auth.signOut.mockResolvedValueOnce({ error: apiError(status, "session_not_found") });
      await expect(supabaseGateway(fake.client).signOut("local")).resolves.toBeUndefined();
    });

    it("throws on any other failure, so a session is never silently kept", async () => {
      const error = apiError(500, "unexpected_failure");
      fake.auth.signOut.mockResolvedValueOnce({ error });
      await expect(supabaseGateway(fake.client).signOut("local")).rejects.toBe(error);
    });
  });

  describe("requestPasswordReset", () => {
    it("sends the link back to our reset page", async () => {
      const result = await supabaseGateway(fake.client).requestPasswordReset(
        "a@b.test",
        "http://127.0.0.1:3300/reset-password",
      );
      expect(result).toEqual({ ok: true });
      expect(fake.auth.resetPasswordForEmail).toHaveBeenCalledWith("a@b.test", {
        redirectTo: "http://127.0.0.1:3300/reset-password",
      });
    });

    it("leaves the redirect to Supabase's default without a verified origin", async () => {
      await supabaseGateway(fake.client).requestPasswordReset("a@b.test", null);
      expect(fake.auth.resetPasswordForEmail).toHaveBeenCalledWith("a@b.test", {});
    });

    it("reports Supabase's own rate limit as a failure", async () => {
      fake.auth.resetPasswordForEmail.mockResolvedValueOnce({
        data: {},
        error: apiError(429, "over_email_send_rate_limit"),
      });
      expect(await supabaseGateway(fake.client).requestPasswordReset("a@b.test", null)).toEqual({
        ok: false,
        code: "over_email_send_rate_limit",
        status: 429,
      });
    });
  });

  describe("verifyRecovery", () => {
    it("exchanges the link's token hash for a recovery session", async () => {
      expect(await supabaseGateway(fake.client).verifyRecovery("hash", "recovery")).toEqual({
        ok: true,
      });
      expect(fake.auth.verifyOtp).toHaveBeenCalledWith({ type: "recovery", token_hash: "hash" });
    });

    it("exchanges a password-setup link's token hash as an invite", async () => {
      expect(await supabaseGateway(fake.client).verifyRecovery("hash", "invite")).toEqual({
        ok: true,
      });
      expect(fake.auth.verifyOtp).toHaveBeenCalledWith({ type: "invite", token_hash: "hash" });
    });

    it("fails for an expired link", async () => {
      fake.auth.verifyOtp.mockResolvedValueOnce({
        data: null,
        error: apiError(403, "otp_expired"),
      });
      expect(await supabaseGateway(fake.client).verifyRecovery("hash", "recovery")).toEqual({
        ok: false,
        code: "otp_expired",
        status: 403,
      });
    });

    it("fails when no session comes back", async () => {
      fake.auth.verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: null });
      expect((await supabaseGateway(fake.client).verifyRecovery("hash", "recovery")).ok).toBe(
        false,
      );
    });
  });

  describe("updatePassword", () => {
    it("updates the signed-in user's password", async () => {
      expect(await supabaseGateway(fake.client).updatePassword("new")).toEqual({ ok: true });
      expect(fake.auth.updateUser).toHaveBeenCalledWith({ password: "new" });
    });

    it("keeps the code the flow maps to its own message", async () => {
      fake.auth.updateUser.mockResolvedValueOnce({
        data: {},
        error: apiError(422, "same_password"),
      });
      expect(await supabaseGateway(fake.client).updatePassword("new")).toEqual({
        ok: false,
        code: "same_password",
        status: 422,
      });
    });

    it("hides anything that is not an Auth error behind null code and status", async () => {
      fake.auth.updateUser.mockResolvedValueOnce({ data: {}, error: new Error("socket closed") });
      expect(await supabaseGateway(fake.client).updatePassword("new")).toEqual({
        ok: false,
        code: null,
        status: null,
      });
    });
  });
});

describe("createGateway", () => {
  it("wraps the request's cookie-bound auth client", async () => {
    const fake = fakeClient();
    createAuthClient.mockResolvedValueOnce(fake.client);
    const gateway = await createGateway();
    await gateway.signOut("local");
    expect(createAuthClient).toHaveBeenCalledOnce();
    expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
