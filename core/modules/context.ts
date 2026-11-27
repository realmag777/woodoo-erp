// The registration API one module receives in `register`: tagged with its id and checked
// against its manifest, so the manifest stays a true list of what the module plugs into.
// The registry closes it when `register` returns: registration happens once, at build time.
import type {
  EmitContext,
  EventName,
  EventPayload,
  FilterArgs,
  FilterName,
  FilterValue,
  HookName,
  HookRegistrar,
} from "../hooks";
import type { SlotName, SlotRegistrar } from "../slots";

import { ModuleError } from "./errors";
import type { ModuleApiMap, ModuleContext, ModuleManifest, ModuleWithApi } from "./types";

export interface ContextParts {
  readonly hooks: HookRegistrar;
  readonly slots: SlotRegistrar;
  /** Emits through the registry's dispatcher (handlers, then the outbox). */
  readonly emit: <N extends EventName>(
    event: N,
    payload: EventPayload<N>,
    context?: EmitContext,
  ) => Promise<void>;
  /** Applies a filter through the registry's dispatcher. */
  readonly applyFilters: <N extends FilterName>(
    name: N,
    value: FilterValue<N>,
    ...args: FilterArgs<N>
  ) => Promise<FilterValue<N>>;
  /** A dependency's API, whatever its enabled state (see the registry). */
  readonly dependencyApi: <Id extends ModuleWithApi>(id: Id) => ModuleApiMap[Id];
}

export interface OpenContext {
  readonly ctx: ModuleContext;
  /** After this, every registration call throws `module_context_closed`. */
  close(): void;
}

export function moduleContext(manifest: ModuleManifest, parts: ContextParts): OpenContext {
  let open = true;

  const checkOpen = (call: string) => {
    if (!open) throw new ModuleError("module_context_closed", { module: manifest.id, call });
  };
  const declaredHook = (call: string, hook: HookName) => {
    checkOpen(call);
    if (!(manifest.hooks ?? []).includes(hook)) {
      throw new ModuleError("module_undeclared_hook", { module: manifest.id, hook });
    }
  };
  const declaredSlot = (slot: SlotName) => {
    checkOpen("registerSlot");
    if (!(manifest.slots ?? []).includes(slot)) {
      throw new ModuleError("module_undeclared_slot", { module: manifest.id, slot });
    }
  };

  const ctx: ModuleContext = {
    moduleId: manifest.id,
    addAction(name, callback, priority) {
      declaredHook("addAction", name);
      parts.hooks.addAction(name, callback, priority);
    },
    addFilter(name, callback, priority) {
      declaredHook("addFilter", name);
      parts.hooks.addFilter(name, callback, priority);
    },
    on(event, handler) {
      declaredHook("on", event);
      parts.hooks.on(event, handler);
    },
    registerSlot(slot, component, options) {
      declaredSlot(slot);
      parts.slots.registerSlot(slot, component, options);
    },
    // Stays usable after registration: handlers emit the module's own events at dispatch (e.g.
    // `crm.deal.won` from the handler of `record.crm.deal.saved`, in the write's transaction).
    // Only events of its own namespace that the manifest declares.
    emit(event, payload, context) {
      if (!event.startsWith(`${manifest.id}.`) || !(manifest.hooks ?? []).includes(event)) {
        return Promise.reject(
          new ModuleError("module_undeclared_hook", { module: manifest.id, hook: event }),
        );
      }
      return parts.emit(event, payload, context);
    },
    // Stays usable after registration: a module asks its own extension points (filters of its
    // namespace that the manifest declares, e.g. sales asking `sales.order.locked_reason`, which
    // invoicing answers) at dispatch.
    applyFilters(name, value, ...args) {
      if (!name.startsWith(`${manifest.id}.`) || !(manifest.hooks ?? []).includes(name)) {
        return Promise.reject(
          new ModuleError("module_undeclared_hook", { module: manifest.id, hook: name }),
        );
      }
      return parts.applyFilters(name, value, ...args);
    },
    // Stays usable after registration: callbacks call their dependencies' APIs at dispatch.
    // Only dependencies: they are guaranteed to exist and to be registered first (1.3, 1.7).
    getModuleApi(id) {
      if (!(manifest.dependencies ?? []).includes(id)) {
        throw new ModuleError("module_not_a_dependency", { module: manifest.id, dependency: id });
      }
      return parts.dependencyApi(id);
    },
  };

  return {
    ctx,
    close: () => {
      open = false;
    },
  };
}
