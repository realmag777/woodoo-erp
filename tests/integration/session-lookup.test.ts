// requireUser's database check (core/auth/session-store.ts) against the local Supabase: a token
// is only good while its session row exists, for its own user, with an active profile.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { authenticate } from "@/core/auth/authenticate";
import { lookupSession } from "@/core/auth/session-store";
import { closeDb } from "@/core/db";
import {
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  setProfile,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

async function insertSession(user: TestUser, notAfter: Date | null = null): Promise<string> {
  const id = randomUUID();
  await fixtureDb()`
    insert into auth.sessions (id, user_id, created_at, updated_at, not_after)
    values (${id}, ${user.userId}, now(), now(), ${notAfter})
  `;
  return id;
}

describe.skipIf(skipDb)("session lookup", () => {
  let user: TestUser;
  let other: TestUser;

  beforeAll(async () => {
    user = await createTestUser("sales");
    other = await createTestUser("admin");
  });

  afterAll(async () => {
    await deleteTestUsers([user, other]);
    await closeFixtureDb();
    await closeDb();
  });

  it("returns the session with the user's profile", async () => {
    const sessionId = await insertSession(user);
    expect(await lookupSession(sessionId, user.userId)).toEqual({
      userId: user.userId,
      email: `test-${user.userId}@woodoo.test`,
      displayName: "Prueba sales",
      role: "sales",
      locale: "es",
      isActive: true,
      notAfter: null,
    });
  });

  it("finds nothing for a session id of another user", async () => {
    const sessionId = await insertSession(other);
    expect(await lookupSession(sessionId, user.userId)).toBeNull();
  });

  it("finds nothing once the session is deleted (sign-out)", async () => {
    const sessionId = await insertSession(user);
    await fixtureDb()`delete from auth.sessions where id = ${sessionId}`;
    expect(await lookupSession(sessionId, user.userId)).toBeNull();
  });

  it("finds nothing for a banned user", async () => {
    const banned = await createTestUser("readonly");
    try {
      const sessionId = await insertSession(banned);
      await fixtureDb()`
        update auth.users set banned_until = now() + interval '1 day' where id = ${banned.userId}
      `;
      expect(await lookupSession(sessionId, banned.userId)).toBeNull();
    } finally {
      await deleteTestUsers([banned]);
    }
  });

  it("feeds authenticate: active → signed in; inactive or expired session → refused", async () => {
    const sessionId = await insertSession(user);
    const claims = {
      sub: user.userId,
      session_id: sessionId,
      exp: Math.floor(Date.now() / 1000) + 600,
      role: "authenticated",
    };
    const run = () =>
      authenticate({ readClaims: async () => claims, lookupSession, now: Date.now });

    expect((await run()).ok).toBe(true);

    // Deactivation ends every session of the user at once (app.core_profiles_deactivated), and
    // reactivation does not bring them back.
    await setProfile(user, { active: false });
    expect(await run()).toEqual({ ok: false, reason: "session-ended" });
    // A session that exists while the profile is inactive is refused too.
    const later = await insertSession(user);
    expect(
      await authenticate({
        readClaims: async () => ({ ...claims, session_id: later }),
        lookupSession,
        now: Date.now,
      }),
    ).toEqual({ ok: false, reason: "inactive" });
    await setProfile(user, { active: true });
    expect(await run()).toEqual({ ok: false, reason: "session-ended" });

    const boxed = await insertSession(user, new Date(Date.now() - 1000));
    expect(
      await authenticate({
        readClaims: async () => ({ ...claims, session_id: boxed }),
        lookupSession,
        now: Date.now,
      }),
    ).toEqual({ ok: false, reason: "session-ended" });
  });
});
