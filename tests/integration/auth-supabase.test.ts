// The auth gateway, the cookie factory and the proxy's session refresh against the LOCAL Supabase
// Auth server (DIRECTRICES 8.3, 14.3): real sign-in, real session cookies with our policy forced
// on them, a real token refresh and the clean-up of a session whose refresh token is dead.
import { randomUUID } from "node:crypto";

import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { supabaseGateway } from "@/core/auth/gateway";
import { hasSessionCookie, refreshSession } from "@/core/auth/proxy-session";
import { createAuthClientWith, type CookieToSet } from "@/core/auth/supabase-client";
import { closeFixtureDb, fixtureDb, skipDb } from "@/tests/helpers/db";

const BASE64_PREFIX = "base64-";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: run \`npm run env:local\``);
  return value;
}

/** A cookie jar standing in for the browser between requests. */
function jar() {
  const cookies = new Map<string, CookieToSet>();
  return {
    cookies,
    adapter: {
      getAll: () => [...cookies.values()].map(({ name, value }) => ({ name, value })),
      setAll: (list: CookieToSet[]) => {
        for (const cookie of list) {
          if (cookie.value) cookies.set(cookie.name, cookie);
          else cookies.delete(cookie.name);
        }
      },
    },
  };
}

type Jar = ReturnType<typeof jar>;

/** The session the cookies hold, chunks joined (@supabase/ssr writes `base64-<base64url JSON>`). */
function readSession(cookies: Map<string, CookieToSet>): {
  name: string;
  session: Record<string, unknown>;
} {
  const names = [...cookies.keys()].filter((name) => /-auth-token(?:\.\d+)?$/.test(name)).sort();
  const base = names[0]?.replace(/\.\d+$/, "") ?? "";
  const joined = names.map((name) => cookies.get(name)?.value ?? "").join("");
  expect(joined.startsWith(BASE64_PREFIX)).toBe(true);
  const json = Buffer.from(joined.slice(BASE64_PREFIX.length), "base64url").toString("utf8");
  return { name: base, session: JSON.parse(json) as Record<string, unknown> };
}

/** A request carrying the jar's session, rewritten by `change` (e.g. to make it expire). */
function requestWithSession(source: Jar, change: (session: Record<string, unknown>) => void) {
  const { name, session } = readSession(source.cookies);
  change(session);
  const value = BASE64_PREFIX + Buffer.from(JSON.stringify(session)).toString("base64url");
  return new NextRequest("http://127.0.0.1:3300/", { headers: { cookie: `${name}=${value}` } });
}

describe.skipIf(skipDb)("Supabase Auth through the gateway and the proxy refresh", () => {
  const email = `auth-it-${randomUUID()}@woodoo.test`;
  // Generated per run: this user exists only for the duration of this file.
  const typedValue = randomUUID();
  let userId = "";
  let signedIn: Jar;

  beforeAll(async () => {
    const response = await fetch(`${env("SUPABASE_URL")}/auth/v1/admin/users`, {
      method: "POST",
      headers: {
        apikey: env("SUPABASE_SECRET_KEY"),
        Authorization: `Bearer ${env("SUPABASE_SECRET_KEY")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, password: typedValue, email_confirm: true }),
    });
    expect(response.status).toBe(200);
    userId = ((await response.json()) as { id: string }).id;

    signedIn = jar();
    const result = await supabaseGateway(createAuthClientWith(signedIn.adapter)).signInWithPassword(
      email,
      typedValue,
    );
    expect(result.ok).toBe(true);
  });

  afterAll(async () => {
    if (userId) await fixtureDb()`delete from auth.users where id = ${userId}`;
    await closeFixtureDb();
  });

  it("refuses a wrong password with Supabase's code only", async () => {
    const result = await supabaseGateway(createAuthClientWith(jar().adapter)).signInWithPassword(
      email,
      `${typedValue}x`,
    );
    expect(result).toEqual({ ok: false, code: "invalid_credentials", status: 400 });
  });

  it("returns verified claims for the new session", async () => {
    const fresh = jar();
    const result = await supabaseGateway(createAuthClientWith(fresh.adapter)).signInWithPassword(
      email,
      typedValue,
    );
    expect(result).toMatchObject({ ok: true, claims: { sub: userId, role: "authenticated" } });
  });

  it("stores the session only in httpOnly, SameSite=Lax cookies on /", () => {
    expect(signedIn.cookies.size).toBeGreaterThan(0);
    for (const cookie of signedIn.cookies.values()) {
      expect(hasSessionCookie({ cookies: { getAll: () => [cookie] } } as never)).toBe(true);
      expect(cookie.options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
      expect(cookie.options.domain).toBeUndefined();
    }
  });

  it("leaves a fresh session alone in the proxy", async () => {
    const request = requestWithSession(signedIn, () => {});
    expect((await refreshSession(request)).cookies).toEqual([]);
  });

  it("refreshes an expiring session and hands the new cookies to request and response", async () => {
    const request = requestWithSession(signedIn, (session) => {
      session.expires_at = Math.floor(Date.now() / 1000) - 60;
    });
    const before = request.cookies.getAll()[0]?.value;

    const result = await refreshSession(request);

    expect(result.cookies.length).toBeGreaterThan(0);
    for (const cookie of result.cookies) {
      expect(cookie.options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    }
    const written = new Map(result.cookies.map((cookie) => [cookie.name, cookie]));
    const { session } = readSession(written);
    expect(session.expires_at).toBeGreaterThan(Date.now() / 1000);
    expect(request.cookies.getAll().map((c) => c.value)).not.toContain(before);
  });

  it("clears the session cookies once the session was signed out (replayed cookies)", async () => {
    const ended = jar();
    const gateway = supabaseGateway(createAuthClientWith(ended.adapter));
    expect((await gateway.signInWithPassword(email, typedValue)).ok).toBe(true);
    const replay = new Map(ended.cookies);
    await gateway.signOut("local");
    const request = requestWithSession({ ...ended, cookies: replay }, (session) => {
      session.expires_at = Math.floor(Date.now() / 1000) - 60;
    });
    // @supabase/auth-js reports the dead refresh token on the console; keep the run quiet.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const result = await refreshSession(request);

      expect(result.cookies.length).toBeGreaterThan(0);
      expect(result.cookies.every((cookie) => cookie.value === "")).toBe(true);
      expect(hasSessionCookie(request)).toBe(false);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ code: "refresh_token_not_found" }),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it.each(["recovery", "invite"] as const)(
    "refuses a %s link that was never issued",
    async (kind) => {
      const result = await supabaseGateway(createAuthClientWith(jar().adapter)).verifyRecovery(
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        kind,
      );
      expect(result.ok).toBe(false);
    },
  );

  it("signs out and clears the cookies; signing out again is harmless", async () => {
    const local = jar();
    const gateway = supabaseGateway(createAuthClientWith(local.adapter));
    expect((await gateway.signInWithPassword(email, typedValue)).ok).toBe(true);
    expect(local.cookies.size).toBeGreaterThan(0);

    await gateway.signOut("local");
    expect(local.cookies.size).toBe(0);
    await expect(gateway.signOut("local")).resolves.toBeUndefined();
  });
});
