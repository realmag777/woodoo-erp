// What the Vitest global setup puts back or removes before a run (tests/global-setup.ts), as pure
// pieces a unit test can check: the order demo users are restored in, and which e-mails belong to
// unit-test users (tests/helpers/db.ts createTestUser) that a crashed run left behind.
import seed from "@/supabase/seed-users.json";

// A type alias, not an interface: postgres.js json() needs an index-signature-compatible shape.
export type DemoRole = { email: string; role: string };

/**
 * The seed's demo users in two groups, admins first: restoring them group by group means the
 * last-admin guard (app.core_profiles_last_admin, checked row by row) always sees an active admin,
 * even when an earlier run left another demo user as the only admin.
 */
export function demoRestoreGroups(users: readonly DemoRole[] = seed.users): DemoRole[][] {
  const plain = users.map(({ email, role }) => ({ email, role }));
  return [
    plain.filter((user) => user.role === "admin"),
    plain.filter((user) => user.role !== "admin"),
  ].filter((group) => group.length > 0);
}

/** A unit-test user's e-mail: `test-<uuid>@woodoo.test`; demo and e2e users never match. */
export const unitTestEmailPattern =
  "^test-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@woodoo[.]test$";

/** Unit-test users younger than this belong to a run that may still be going. */
export const staleAfter = "1 hour";
