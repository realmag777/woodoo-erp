// Who is signed in (DIRECTRICES 2.4, 14.3). Pure logic with its inputs passed in, so every case
// is unit-tested; core/auth/session.ts wires it to Supabase Auth and the database.
//
// A request is authenticated only when all of these hold:
// 1. the access token's signature is valid (Supabase `getClaims`, done by `readClaims`);
// 2. it has not expired (checked again here, the clock is ours);
// 3. its session still exists in auth.sessions — so a token is dead the moment its session is
//    signed out, not only when it expires (replayed cookies after logout are refused);
// 4. the user has an active profile.
import { z } from "zod";

import type { Actor } from "@/core/db";
import { roles, type Role } from "@/core/permissions/types";

const claimsSchema = z.object({
  sub: z.uuid(),
  session_id: z.uuid(),
  exp: z.number().int().positive(),
  role: z.literal("authenticated"),
});

/** What core/auth/session-store.ts reads for a session (null when the session does not exist). */
export interface SessionRecord {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly role: string | null;
  readonly locale: string | null;
  readonly isActive: boolean;
  readonly notAfter: Date | null;
}

export interface SessionUser {
  readonly id: string;
  readonly sessionId: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: Role;
  readonly locale: string;
}

/** The signed-in person: `actor` goes to withActor, `user` to the UI. */
export interface AuthContext {
  readonly actor: Actor & { kind: "human" };
  readonly user: SessionUser;
}

export type AuthFailure = "no-session" | "invalid-token" | "expired" | "session-ended" | "inactive";

export type AuthResult =
  | { readonly ok: true; readonly context: AuthContext }
  | { readonly ok: false; readonly reason: AuthFailure };

export interface AuthenticateDeps {
  /** Verified claims of the request's access token, or null without a (valid) token. */
  readClaims(): Promise<unknown>;
  lookupSession(sessionId: string, userId: string): Promise<SessionRecord | null>;
  now(): number;
}

const fail = (reason: AuthFailure): AuthResult => ({ ok: false, reason });

const isRole = (value: unknown): value is Role =>
  typeof value === "string" && (roles as readonly string[]).includes(value);

export async function authenticate(deps: AuthenticateDeps): Promise<AuthResult> {
  const raw = await deps.readClaims();
  if (raw === null || raw === undefined) return fail("no-session");

  const claims = claimsSchema.safeParse(raw);
  if (!claims.success) return fail("invalid-token");
  const { sub: userId, session_id: sessionId, exp } = claims.data;
  if (exp * 1000 <= deps.now()) return fail("expired");

  const session = await deps.lookupSession(sessionId, userId);
  if (!session || session.userId !== userId) return fail("session-ended");
  if (session.notAfter && session.notAfter.getTime() <= deps.now()) return fail("session-ended");
  if (!session.isActive || !isRole(session.role)) return fail("inactive");

  return {
    ok: true,
    context: {
      actor: { kind: "human", userId },
      user: {
        id: userId,
        sessionId,
        email: session.email,
        displayName: session.displayName?.trim() || session.email,
        role: session.role,
        locale: session.locale ?? "",
      },
    },
  };
}
