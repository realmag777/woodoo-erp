// Port for the enabled state of modules (DIRECTRICES 1.7). The Postgres store is in
// postgres-state.ts; `Ctx` says who changes the state (the Postgres store needs an actor).

export interface ModuleStateStore<Ctx = unknown> {
  /** Stored states by module id. A module without a stored state is enabled. */
  getEnabled(): Promise<Readonly<Record<string, boolean>>>;
  setEnabled(id: string, enabled: boolean, ctx: Ctx): Promise<void>;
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
    },
  };
}
