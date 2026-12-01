// The auth server actions: the same-origin check in front of every flow (CSRF, DIRECTRICES 14.3),
// form fields read as text only, the live dependencies (gateway, rate limiter, session store)
// and how flow outcomes end (form state or redirect). Supabase Auth, the rate limiter and the
// session store are replaced; the flows' own rules are covered in flows.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { redirectOf } from "@/tests/helpers/next";

import type { AuthGateway } from "./flows";

const userId = "00000000-0000-4000-8000-000000000001";
const sessionId = "00000000-0000-4000-8000-0000000000aa";
// Not real credentials: values the fake gateway accepts and the schemas allow.
const typed = "una-clave-cualquiera";
const strongValue = "Nueva-clave-2027";
const linkHash = "0123456789abcdef0123456789abcdef";

const mocks = vi.hoisted(() => ({
  headers: new Headers(),
  rateLimit: vi.fn(async () => true),
  lookupSession: vi.fn(),
  createGateway: vi.fn(),
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("next/headers", () => ({ headers: async () => mocks.headers }));
vi.mock("next/navigation", async () => ({
  redirect: (await import("@/tests/helpers/next")).fakeRedirect,
}));
vi.mock("@/core/rate-limit", () => ({ rateLimit: mocks.rateLimit }));
vi.mock("./session-store", () => ({ lookupSession: mocks.lookupSession }));
vi.mock("./gateway", () => ({ createGateway: mocks.createGateway }));
vi.mock("@/core/logger", () => ({ logger: { child: () => mocks.log } }));

import { forgotPasswordAction, resetPasswordAction, signInAction, signOutAction } from "./actions";
import { initialFormState } from "./form-state";

function gateway(): { [K in keyof AuthGateway]: ReturnType<typeof vi.fn> } & AuthGateway {
  return {
    signInWithPassword: vi.fn(async () => ({
      ok: true as const,
      claims: {
        sub: userId,
        session_id: sessionId,
        exp: Math.floor(Date.now() / 1000) + 600,
        role: "authenticated",
      },
    })),
    signOut: vi.fn(async () => {}),
    requestPasswordReset: vi.fn(async () => ({ ok: true as const })),
    verifyRecovery: vi.fn(async () => ({ ok: true as const })),
    updatePassword: vi.fn(async () => ({ ok: true as const })),
  };
}

const sameOrigin = () =>
  new Headers({
    host: "127.0.0.1:3300",
    origin: "http://127.0.0.1:3300",
    "x-forwarded-for": "203.0.113.9",
  });

function form(values: Record<string, string | Blob>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

let auth: ReturnType<typeof gateway>;

beforeEach(() => {
  vi.clearAllMocks();
  auth = gateway();
  mocks.createGateway.mockResolvedValue(auth);
  mocks.rateLimit.mockResolvedValue(true);
  mocks.lookupSession.mockResolvedValue({
    userId,
    email: "ana@woodoo.test",
    displayName: "Ana",
    role: "admin",
    locale: "es",
    isActive: true,
    notAfter: null,
  });
  mocks.headers = sameOrigin();
});

describe.each([
  ["signInAction", () => signInAction(initialFormState, form({ email: "ana@woodoo.test" }))],
  ["forgotPasswordAction", () => forgotPasswordAction(initialFormState, form({ email: "a@b.es" }))],
  ["resetPasswordAction", () => resetPasswordAction(initialFormState, form({ tokenHash: "x" }))],
])("%s from another site", (_name, run) => {
  it.each([
    ["another origin", { host: "127.0.0.1:3300", origin: "https://evil.test" }],
    ["no Origin header", { host: "127.0.0.1:3300" }],
  ])("is refused with %s, before any flow runs", async (_case, headers) => {
    mocks.headers = new Headers(headers);
    expect(await run()).toEqual({ status: "error", formError: "requestRefused" });
    expect(mocks.createGateway).not.toHaveBeenCalled();
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.log.warn).toHaveBeenCalledWith("auth request refused", { reason: "cross-origin" });
  });
});

describe("signInAction", () => {
  it("signs in and redirects to the safe next path", async () => {
    const data = form({ email: "Ana@Woodoo.test", password: typed, next: "/contacts?page=2" });
    expect(await redirectOf(signInAction(initialFormState, data))).toBe("/contacts?page=2");
    expect(auth.signInWithPassword).toHaveBeenCalledWith("ana@woodoo.test", typed);
    expect(mocks.lookupSession).toHaveBeenCalledWith(sessionId, userId);
  });

  it("counts the attempt per client IP in the Postgres rate limiter", async () => {
    await redirectOf(signInAction(initialFormState, form({ email: "a@b.es", password: typed })));
    const buckets = mocks.rateLimit.mock.calls.map((call) => (call as unknown[])[0]);
    expect(buckets).toContain("auth:signin:ip:203.0.113.9");
    expect(mocks.rateLimit).toHaveBeenCalledWith("auth:signin:ip:203.0.113.9", 20, 300);
  });

  it("answers a wrong password with the form error and keeps the typed e-mail", async () => {
    auth.signInWithPassword.mockResolvedValueOnce({
      ok: false,
      code: "invalid_credentials",
      status: 400,
    });
    const state = await signInAction(
      initialFormState,
      form({ email: "ana@woodoo.test", password: typed }),
    );
    expect(state).toEqual({
      status: "error",
      formError: "invalidCredentials",
      email: "ana@woodoo.test",
      attempt: 1,
    });
    // Each answer counts, so the form gives the cleared password a fresh field (round 2, L10).
    auth.signInWithPassword.mockResolvedValueOnce({
      ok: false,
      code: "invalid_credentials",
      status: 400,
    });
    const again = await signInAction(state, form({ email: "ana@woodoo.test", password: typed }));
    expect(again.attempt).toBe(2);
  });

  it("reads text fields only: a file in place of the e-mail is a missing e-mail", async () => {
    const data = form({ email: new Blob(["ana@woodoo.test"]), password: typed });
    const state = await signInAction(initialFormState, data);
    expect(state.status).toBe("error");
    expect(state.fieldErrors?.email).toBeDefined();
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });
});

describe("forgotPasswordAction", () => {
  it("sends the reset e-mail with a link back to this origin", async () => {
    const state = await forgotPasswordAction(initialFormState, form({ email: "ana@woodoo.test" }));
    expect(state).toEqual({ status: "sent" });
    expect(auth.requestPasswordReset).toHaveBeenCalledWith(
      "ana@woodoo.test",
      "http://127.0.0.1:3300/reset-password",
    );
  });
});

describe("resetPasswordAction", () => {
  it("sets the new password, ends every session and goes to sign-in", async () => {
    const data = form({ tokenHash: linkHash, password: strongValue, confirm: strongValue });
    expect(await redirectOf(resetPasswordAction(initialFormState, data))).toBe(
      "/login?notice=reset-done",
    );
    expect(auth.verifyRecovery).toHaveBeenCalledWith(linkHash, "recovery");
    expect(auth.updatePassword).toHaveBeenCalledWith(strongValue);
    expect(auth.signOut).toHaveBeenCalledWith("global");
  });

  it("keeps the form when the confirmation does not match", async () => {
    const data = form({ tokenHash: linkHash, password: strongValue, confirm: `${strongValue}x` });
    const state = await resetPasswordAction(initialFormState, data);
    expect(state.status).toBe("error");
    expect(auth.verifyRecovery).not.toHaveBeenCalled();
  });
});

describe("signOutAction", () => {
  it("ends this session and shows the signed-out notice", async () => {
    expect(await redirectOf(signOutAction())).toBe("/login?notice=signed-out");
    expect(auth.signOut).toHaveBeenCalledWith("local");
  });

  it("sends a cross-site request home without touching the session", async () => {
    mocks.headers = new Headers({ host: "127.0.0.1:3300", origin: "https://evil.test" });
    expect(await redirectOf(signOutAction())).toBe("/");
    expect(mocks.createGateway).not.toHaveBeenCalled();
  });
});

describe("initialFormState", () => {
  it("starts every auth form idle, without errors or an echoed e-mail", () => {
    expect(initialFormState).toEqual({ status: "idle" });
  });
});
