// getCurrentUser / requireUser wired to Supabase Auth and the session store (both replaced
// here): guests get null or a redirect to /login that comes back to the page they asked for.
// authenticate's own rules are covered in authenticate.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { redirectOf } from "@/tests/helpers/next";

import type { SessionRecord } from "./authenticate";
import { REQUEST_PATH_HEADER } from "./proxy-session";

const userId = "00000000-0000-4000-8000-000000000001";
const sessionId = "00000000-0000-4000-8000-0000000000aa";

const mocks = vi.hoisted(() => ({
  getClaims: vi.fn(),
  lookupSession: vi.fn(),
  connection: vi.fn(async () => {}),
  headers: new Headers(),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  // Outside a React server render there is no request scope to cache in.
  cache: <F>(fn: F) => fn,
}));
vi.mock("next/server", () => ({ connection: mocks.connection }));
vi.mock("next/headers", () => ({ headers: async () => mocks.headers }));
vi.mock("next/navigation", async () => ({
  redirect: (await import("@/tests/helpers/next")).fakeRedirect,
}));
vi.mock("./supabase", () => ({
  createAuthClient: async () => ({ auth: { getClaims: mocks.getClaims } }),
}));
vi.mock("./session-store", () => ({ lookupSession: mocks.lookupSession }));

import { getCurrentUser, requireUser } from "./session";

const validClaims = () => ({
  sub: userId,
  session_id: sessionId,
  exp: Math.floor(Date.now() / 1000) + 600,
  role: "authenticated",
});

const active: SessionRecord = {
  userId,
  email: "ana@woodoo.test",
  displayName: "Ana",
  role: "sales",
  locale: "en",
  isActive: true,
  notAfter: null,
};

describe("current user", () => {
  beforeEach(() => {
    mocks.getClaims.mockReset();
    mocks.lookupSession.mockReset();
    mocks.connection.mockClear();
    mocks.headers = new Headers();
    mocks.getClaims.mockResolvedValue({ data: { claims: validClaims() }, error: null });
    mocks.lookupSession.mockResolvedValue(active);
  });

  it("returns the signed-in user and the actor for withActor", async () => {
    const context = await getCurrentUser();
    expect(context?.actor).toEqual({ kind: "human", userId });
    expect(context?.user).toMatchObject({ id: userId, sessionId, role: "sales", locale: "en" });
    expect(mocks.lookupSession).toHaveBeenCalledWith(sessionId, userId);
  });

  it("is never prerendered: each call waits for the request", async () => {
    await getCurrentUser();
    expect(mocks.connection).toHaveBeenCalled();
  });

  it("returns null for a guest without a token", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: null });
    expect(await getCurrentUser()).toBeNull();
    expect(mocks.lookupSession).not.toHaveBeenCalled();
  });

  it("returns null when the token does not verify", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: new Error("invalid JWT") });
    expect(await getCurrentUser()).toBeNull();
  });

  it("returns null once the session is signed out", async () => {
    mocks.lookupSession.mockResolvedValue(null);
    expect(await getCurrentUser()).toBeNull();
  });

  it("requireUser returns the context of a valid session", async () => {
    expect((await requireUser()).user.email).toBe("ana@woodoo.test");
  });

  it("requireUser sends guests to /login and back to the page they asked for", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: null });
    mocks.headers = new Headers({ [REQUEST_PATH_HEADER]: "/contacts?page=2" });
    expect(await redirectOf(requireUser())).toBe("/login?next=%2Fcontacts%3Fpage%3D2");
  });

  it("requireUser sends inactive users to plain /login without the path header", async () => {
    mocks.lookupSession.mockResolvedValue({ ...active, isActive: false });
    expect(await redirectOf(requireUser())).toBe("/login");
  });

  it("requireUser never sends anyone to another site", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: null });
    mocks.headers = new Headers({ [REQUEST_PATH_HEADER]: "//evil.test/x" });
    expect(await redirectOf(requireUser())).toBe("/login");
  });
});
