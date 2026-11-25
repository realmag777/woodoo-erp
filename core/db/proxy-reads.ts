// What proxy.ts reads from the database before a page renders (DIRECTRICES 1.7, 2.7): the stored
// module states, through app.module_states() as role `anon` — the same function and role the
// module registry uses (core/modules/postgres-state.ts). The proxy is not a React server bundle,
// so this file has no "server-only" marker; nothing in the browser imports it. It keeps its own
// one-connection client: the proxy runs in its own module context, and a client it created must
// never be handed to the page renders (they keep theirs, core/db/pool.ts).
import postgres, { type Sql } from "postgres";

const holder = globalThis as typeof globalThis & { __woodooProxySql?: Sql };

function proxyClient(): Sql {
  if (!holder.__woodooProxySql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set: run `npm run env:local`");
    holder.__woodooProxySql = postgres(url, {
      prepare: false, // transaction-mode pooler
      max: 1,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
    });
  }
  return holder.__woodooProxySql;
}

/** Stored enabled flags by module id (modules without a row are enabled by default). */
export async function readModuleStates(): Promise<Readonly<Record<string, boolean>>> {
  return proxyClient().begin(async (tx) => {
    await tx`set local role anon`;
    const rows = await tx<{ module_id: string; enabled: boolean }[]>`
      select module_id, enabled from app.module_states()
    `;
    return Object.fromEntries(rows.map((row) => [row.module_id, row.enabled]));
  }) as Promise<Readonly<Record<string, boolean>>>;
}

/** Closes the proxy's client (tests). */
export async function closeProxyReads(): Promise<void> {
  const client = holder.__woodooProxySql;
  holder.__woodooProxySql = undefined;
  await client?.end({ timeout: 5 });
}
