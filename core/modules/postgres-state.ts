// Postgres store for the enabled state of modules (DIRECTRICES 1.7): table
// app.core_module_state. Reads go through app.module_states() as `anon` (the registry loads them
// at boot, before anyone signs in) and are cached briefly; writes go through `write` — the
// record service as the acting user (core/modules/state-writer.ts): one operation, audited,
// undoable, refused by RLS without the `modules` capability.
import "server-only";

import { withAnonymous, type Actor } from "../db";

import type { ModuleStateChange, ModuleStateStore } from "./state";

export interface PostgresModuleStateStoreOptions<Ctx> {
  /** The actor behind a registry context. */
  readonly actorOf: (ctx: Ctx) => Actor;
  /** Stores one module's state as `actor` (the engine passes the record-service writer). */
  readonly write: (actor: Actor, moduleId: string, enabled: boolean) => Promise<ModuleStateChange>;
  /** How long reads are served from memory. Default 10 s. */
  readonly cacheMs?: number;
  readonly now?: () => number;
}

export function createPostgresModuleStateStore<Ctx>(
  options: PostgresModuleStateStoreOptions<Ctx>,
): ModuleStateStore<Ctx> {
  const cacheMs = options.cacheMs ?? 10_000;
  const now = options.now ?? Date.now;
  let cached: { at: number; states: Readonly<Record<string, boolean>> } | undefined;

  return {
    async getEnabled() {
      if (cached && now() - cached.at < cacheMs) return cached.states;
      const rows = await withAnonymous(
        (tx) =>
          tx<{ module_id: string; enabled: boolean }[]>`
            select module_id, enabled from app.module_states()
          `,
      );
      const states = Object.freeze(
        Object.fromEntries(rows.map((row) => [row.module_id, row.enabled])),
      );
      cached = { at: now(), states };
      return states;
    },

    invalidate() {
      cached = undefined;
    },

    async setEnabled(id, enabled, ctx) {
      try {
        return await options.write(options.actorOf(ctx), id, enabled);
      } finally {
        // Another process keeps its cache up to cacheMs; this one sees the change at once.
        cached = undefined;
      }
    },
  };
}
