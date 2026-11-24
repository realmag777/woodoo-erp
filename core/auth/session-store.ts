// Reads a session and its user's profile for core/auth/session.ts. A system job (DIRECTRICES
// 2.7): auth.sessions belongs to Supabase Auth and is not readable as `authenticated`, and this
// check runs before there is a verified actor to act as. Listed in docs/service-role-usage.md.
// It reads exactly one session, by the id and user id taken from a verified access token.
import "server-only";

import { withSystem } from "@/core/db";

import type { SessionRecord } from "./authenticate";

interface Row {
  user_id: string;
  email: string | null;
  display_name: string | null;
  role: string | null;
  locale: string | null;
  is_active: boolean | null;
  not_after: Date | null;
}

export async function lookupSession(
  sessionId: string,
  userId: string,
): Promise<SessionRecord | null> {
  const rows = await withSystem(
    "session-lookup",
    (tx) => tx<Row[]>`
      select s.user_id, u.email, p.display_name, p.role, p.locale, p.is_active, s.not_after
      from auth.sessions s
      join auth.users u on u.id = s.user_id
      left join app.core_profiles p on p.user_id = s.user_id
      where s.id = ${sessionId}
        and s.user_id = ${userId}
        and u.deleted_at is null
        and (u.banned_until is null or u.banned_until <= now())
    `,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    userId: row.user_id,
    email: row.email ?? "",
    displayName: row.display_name,
    role: row.role,
    locale: row.locale,
    isActive: row.is_active === true,
    notAfter: row.not_after,
  };
}
