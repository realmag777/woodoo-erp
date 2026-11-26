// Playwright global setup: before any project runs, the leftovers of e2e runs that died before
// their cleanup are removed, whatever their age (no spec runs yet, so none can be in use): users
// and custom fields tagged with a run tag (helpers/users.ts runTag — e.g. the second admin of the
// timeline spec, which would make the demo admin not the only one), and the notes left on user
// records that no longer exist. Demo users carry no run tag and are never touched. What the serial
// specs change for everyone (a module turned off, a level lowered), as their journal lists it,
// is put back (helpers/crm.ts restoreSharedState); other role permissions and admin overrides are
// left as they are. Inside specs the one-hour rule stays (helpers/cleanup.ts),
// since another run may be going. Local stack only, like every e2e helper: a DATABASE_URL that is
// not the local stack is refused before anything connects (scripts/db/local-target.mts).
import postgres from "postgres";

import { removeStaleRuns } from "./helpers/cleanup";
import { closeCrmDb, restoreSharedState } from "./helpers/crm";
import { requireEnv } from "./helpers/env";
import { assertLocalDatabase } from "../scripts/db/local-target.mts";

export default async function globalSetup(): Promise<void> {
  const url = assertLocalDatabase(requireEnv("DATABASE_URL"));
  await removeStaleRuns("0 seconds");
  await restoreSharedState();
  await closeCrmDb();
  const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });
  try {
    // Notes are audited: a system job (actor type `system`); their notifications go with them.
    await sql.begin(async (tx) => {
      await tx`select set_config('app.actor_type', 'system', true)`;
      await tx`
        delete from app.core_notes n
        where n.subject = 'core.user'
          and not exists (select 1 from app.core_profiles p where p.user_id = n.record_id)
      `;
    });
  } finally {
    await sql.end({ timeout: 5 });
  }
}
