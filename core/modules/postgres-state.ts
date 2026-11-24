// Postgres store for the enabled state of modules (DIRECTRICES 1.7): table
// app.core_module_state. Reads go through app.module_states() as `anon` (the registry loads them
// at boot, before anyone signs in) and are cached briefly; writes run as the acting user, so RLS
// refuses them without the `modules` capability.
import "server-only";

import { dbErrorCodes, isDbError, withActor, withAnonymous, type Actor } from "../db";
import { PermissionError } from "../permissions/errors";

import type { ModuleStateStore } from "./state";

export interface PostgresModuleStateStoreOptions<Ctx> {
  /** The actor behind a registry context. */
  readonly actorOf: (ctx: Ctx) => Actor;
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

    async setEnabled(id, enabled, ctx) {
      try {
        await withActor(
          options.actorOf(ctx),
          (tx) => tx`
            insert into app.core_module_state (module_id, enabled)
            values (${id}, ${enabled})
            on conflict (module_id) do update set enabled = excluded.enabled
          `,
        );
      } catch (error) {
        if (isDbError(error, dbErrorCodes.insufficientPrivilege)) {
          throw new PermissionError("forbidden", { subject: "modules" }, { cause: error });
        }
        throw error;
      } finally {
        // Another process keeps its cache up to cacheMs; this one sees the change at once.
        cached = undefined;
      }
    },
  };
}
