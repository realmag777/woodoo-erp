// The module registry (DIRECTRICES 1.7): validates manifests, orders modules by dependency,
// keeps the enabled state and gives each module a registration API tagged with its id.
//
// Every module's `register` runs once, enabled or not. Disabled modules are filtered out at
// dispatch (hooks, events, slots, webhook events, public API), so enabling or disabling a
// module at runtime needs no rebuild and no re-registration (serverless friendly).
import { createHooks, type EventName, type EventOutbox, type Hooks } from "../hooks";
import type { PermissionChecker } from "../permissions/types";
import { createSlots, type Slots } from "../slots";

import { moduleContext } from "./context";
import { ModuleError } from "./errors";
import { resolveOrder } from "./order";
import type { ModuleStateChange, ModuleStateStore } from "./state";
import type { ModuleApiMap, ModuleManifest, ModuleWithApi } from "./types";
import { checkUniqueness, validateManifest } from "./validate";

export interface ModuleInfo {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly dependencies: readonly string[];
  /** Effective: stored (or default) enabled, and every dependency enabled. */
  readonly enabled: boolean;
}

export interface ModuleRegistryOptions<Ctx> {
  /** Decides slot entries guarded by a permission (2.2 provides the real checker). */
  readonly permissions: PermissionChecker<Ctx>;
  /** Receives every emitted event (2.3 provides the Postgres outbox). */
  readonly outbox: EventOutbox;
}

export interface ModuleRegistry<Ctx> {
  /** Dispatch (`doAction`, `applyFilters`, `emit`) and core registration. */
  readonly hooks: Hooks;
  /** `getSlotEntries` and core registration. */
  readonly slots: Slots<Ctx>;
  /** All modules in dependency order, with their effective enabled state. */
  list(): ModuleInfo[];
  isEnabled(id: string): boolean;
  /**
   * Enables or disables a module and stores the state. Rejected with a ModuleError when an
   * enabled module depends on it (disable those first) or when one of its dependencies is
   * disabled (enable those first). `ctx` is who makes the change; the store checks it (the
   * Postgres store writes as that actor, so RLS refuses it without the `modules` capability).
   * Returns the store's operation (one per change, undoable) when the Postgres store wrote one.
   */
  setEnabled(id: string, enabled: boolean, ctx: Ctx): Promise<ModuleStateChange>;
  /** Reloads the enabled state from the store (another process may have changed it). */
  refresh(): Promise<void>;
  /** Events that enabled modules declare deliverable to webhooks. */
  webhookEvents(): EventName[];
  /** The public API of an enabled module (DIRECTRICES 1.3). */
  getModuleApi<Id extends ModuleWithApi>(id: Id): ModuleApiMap[Id];
}

export async function createModuleRegistry<Ctx>(
  modules: readonly ModuleManifest[],
  stateStore: ModuleStateStore<Ctx>,
  options: ModuleRegistryOptions<Ctx>,
): Promise<ModuleRegistry<Ctx>> {
  modules.forEach((manifest, index) => validateManifest(manifest, index));
  checkUniqueness(modules);
  const byId = new Map(modules.map((manifest) => [manifest.id, manifest]));
  const ordered = resolveOrder(modules).map((id) => byId.get(id) as ModuleManifest);

  let enabled = new Set<string>();

  const refresh = async () => {
    const stored = await stateStore.getEnabled();
    const next = new Set<string>();
    // In dependency order: a module counts as enabled only if all its dependencies are.
    for (const manifest of ordered) {
      const wanted = stored[manifest.id] ?? true;
      if (wanted && (manifest.dependencies ?? []).every((dependency) => next.has(dependency))) {
        next.add(manifest.id);
      }
    }
    enabled = next;
  };

  const isEnabled = (id: string) => enabled.has(id);

  const webhookEvents = (): EventName[] => [
    ...new Set(ordered.filter((m) => isEnabled(m.id)).flatMap((m) => m.webhookEvents ?? [])),
  ];

  const hooks = createHooks({
    outbox: options.outbox,
    isEnabled,
    isDeliverable: (event) => webhookEvents().includes(event),
  });
  const slots = createSlots<Ctx>({ permissions: options.permissions, isEnabled });

  const apiOf = <Id extends ModuleWithApi>(id: Id, requireEnabled: boolean): ModuleApiMap[Id] => {
    const manifest = byId.get(id);
    if (!manifest) throw new ModuleError("module_not_found", { module: id });
    if (requireEnabled && !isEnabled(id)) throw new ModuleError("module_disabled", { module: id });
    if (!manifest.api) throw new ModuleError("module_api_missing", { module: id });
    return manifest.api as ModuleApiMap[Id];
  };
  const getModuleApi = <Id extends ModuleWithApi>(id: Id) => apiOf(id, true);
  // A module reaches a dependency only from its own code, which runs at dispatch only while
  // it is enabled, and then its dependencies are enabled too. During `register` both may be
  // disabled; registration must still succeed for any stored state (cold starts), so the
  // dependency API is handed out without the enabled check.
  const dependencyApi = <Id extends ModuleWithApi>(id: Id) => apiOf(id, false);

  const setEnabled = async (id: string, wanted: boolean, ctx: Ctx) => {
    const manifest = byId.get(id);
    if (!manifest) throw new ModuleError("module_not_found", { module: id });
    await refresh();
    if (wanted) {
      const disabled = (manifest.dependencies ?? []).filter((dependency) => !isEnabled(dependency));
      if (disabled.length > 0) {
        throw new ModuleError("module_dependency_disabled", { module: id, dependencies: disabled });
      }
    } else {
      const dependents = ordered
        .filter((other) => isEnabled(other.id) && (other.dependencies ?? []).includes(id))
        .map((other) => other.id);
      if (dependents.length > 0) {
        throw new ModuleError("module_has_enabled_dependents", { module: id, dependents });
      }
    }
    const change = await stateStore.setEnabled(id, wanted, ctx);
    await refresh();
    return change;
  };

  await refresh();

  for (const manifest of ordered) {
    const { ctx, close } = moduleContext(manifest, {
      hooks: hooks.forOwner(manifest.id),
      slots: slots.forOwner(manifest.id),
      dependencyApi,
    });
    try {
      await manifest.register?.(ctx);
    } catch (error) {
      if (error instanceof ModuleError) throw error;
      throw new ModuleError("module_register_failed", { module: manifest.id }, { cause: error });
    } finally {
      // Registration happens once, here; later calls would grow the hook lists at runtime.
      close();
    }
  }

  return {
    hooks,
    slots,
    list: () =>
      ordered.map((manifest) => ({
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        dependencies: manifest.dependencies ?? [],
        enabled: isEnabled(manifest.id),
      })),
    isEnabled,
    setEnabled,
    refresh,
    webhookEvents,
    getModuleApi,
  };
}
