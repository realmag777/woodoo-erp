// The one Postgres client of the server (DIRECTRICES 2.7). It connects to DATABASE_URL, the
// Supabase pooler (Supavisor) in transaction mode, so: no prepared statements, and nothing
// session-level — every per-request setting is made inside a transaction (see transaction.ts).
import "server-only";

import postgres, { type Sql, type TransactionSql } from "postgres";

/** A transaction handle: tagged-template queries, `tx(identifier)` for identifiers. */
export type Tx = TransactionSql;

// One client per process, kept on globalThis so dev-server reloads do not open new pools.
const holder = globalThis as typeof globalThis & { __woodooSql?: Sql };

function poolSize(): number {
  const value = Number(process.env.DATABASE_POOL_MAX);
  // Small by default: serverless functions each open their own pool against the pooler.
  return Number.isInteger(value) && value > 0 ? value : 5;
}

/** The shared client. Server code uses withActor / withAnonymous / withSystem, not this. */
export function sqlClient(): Sql {
  if (!holder.__woodooSql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set: run `npm run env:local`");
    holder.__woodooSql = postgres(url, {
      prepare: false, // transaction-mode pooler: prepared statements would hit other backends
      max: poolSize(),
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
    });
  }
  return holder.__woodooSql;
}

/** Closes the shared client (CLI scripts and tests). */
export async function closeDb(): Promise<void> {
  const client = holder.__woodooSql;
  holder.__woodooSql = undefined;
  await client?.end({ timeout: 5 });
}
