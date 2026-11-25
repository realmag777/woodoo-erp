// Port for the enabled state of modules (DIRECTRICES 1.7). The Postgres store is in
// postgres-state.ts; `Ctx` says who changes the state (the Postgres store needs an actor).

/** What storing a state did: the operation to offer "Undo" for (none when nothing changed). */
export interface ModuleStateChange {
  readonly operationId: string | null;
}

export interface ModuleStateStore<Ctx = unknown> {
  /** Stored states by module id. A module without a stored state is enabled. */
  getEnabled(): Promise<Readonly<Record<string, boolean>>>;
  setEnabled(id: string, enabled: boolean, ctx: Ctx): Promise<ModuleStateChange>;
  /** Forgets cached states (a state changed through another path, e.g. an undo). */
  invalidate?(): void;
}

/** In-memory store for tests. */
export function createMemoryModuleStateStore(
  initial: Readonly<Record<string, boolean>> = {},
): ModuleStateStore {
  const states: Record<string, boolean> = { ...initial };
  return {
    async getEnabled() {
      return { ...states };
    },
    async setEnabled(id, enabled) {
      states[id] = enabled;
      return { operationId: null };
    },
  };
}
