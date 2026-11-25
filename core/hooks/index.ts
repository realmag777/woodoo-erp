// Hooks API (DIRECTRICES 1.4): actions, filters and domain events with typed names.
//
// Every registration is tagged with its owner (a module id, or CORE_OWNER). Dispatch skips the
// callbacks of disabled owners, so a module disabled at runtime contributes nothing without a
// rebuild (1.7). Callbacks may be async; dispatch awaits them one by one, in order, and lets
// any error propagate to the caller.
import { createActions, type ActionCallback } from "./actions";
import { createEvents, type EventHandler } from "./events";
import { createFilters, type FilterCallback, type FilterTrace } from "./filters";
import type { EmitContext, EventOutbox } from "./outbox";
import {
  CORE_OWNER,
  type ActionArgs,
  type ActionName,
  type EventName,
  type EventPayload,
  type FilterArgs,
  type FilterName,
  type FilterValue,
  type OwnerEnabled,
} from "./registry";

export * from "./registry";
export type { ActionCallback } from "./actions";
export type { EventHandler } from "./events";
export type { FilterCallback, FilterTrace } from "./filters";
export {
  createMemoryOutbox,
  type EmitContext,
  type EventOutbox,
  type MemoryOutbox,
  type OutboxAppendOptions,
  type OutboxRecord,
} from "./outbox";

/** Registration with a fixed owner. Lower priority runs first; the default is 10. */
export interface HookRegistrar {
  addAction<N extends ActionName>(name: N, callback: ActionCallback<N>, priority?: number): void;
  addFilter<N extends FilterName>(name: N, callback: FilterCallback<N>, priority?: number): void;
  on<N extends EventName>(event: N, handler: EventHandler<N>): void;
}

export interface HookDispatcher {
  doAction<N extends ActionName>(name: N, ...args: ActionArgs<N>): Promise<void>;
  applyFilters<N extends FilterName>(
    name: N,
    value: FilterValue<N>,
    ...args: FilterArgs<N>
  ): Promise<FilterValue<N>>;
  /** `applyFilters` with the value after each owner's callback (core/hooks/filters.ts). */
  traceFilters<N extends FilterName>(
    name: N,
    value: FilterValue<N>,
    ...args: FilterArgs<N>
  ): Promise<FilterTrace<N>>;
  emit<N extends EventName>(
    event: N,
    payload: EventPayload<N>,
    context?: EmitContext,
  ): Promise<void>;
}

/** The hook system. Its own `addAction`/`addFilter`/`on` register as the core. */
export interface Hooks extends HookRegistrar, HookDispatcher {
  /** Registration tagged with `owner`; the module registry hands one to each module. */
  forOwner(owner: string): HookRegistrar;
}

export interface HooksOptions {
  readonly outbox: EventOutbox;
  /** Default: every owner is enabled. */
  readonly isEnabled?: OwnerEnabled;
  /** Default: no event is deliverable to webhooks. */
  readonly isDeliverable?: (event: EventName) => boolean;
}

export function createHooks(options: HooksOptions): Hooks {
  const ownerEnabled = options.isEnabled ?? (() => true);
  // The core is never disabled.
  const isEnabled: OwnerEnabled = (owner) => owner === CORE_OWNER || ownerEnabled(owner);

  const actions = createActions(isEnabled);
  const filters = createFilters(isEnabled);
  const events = createEvents({
    isEnabled,
    outbox: options.outbox,
    isDeliverable: options.isDeliverable ?? (() => false),
  });

  const forOwner = (owner: string): HookRegistrar => ({
    addAction: (name, callback, priority) => actions.add(owner, name, callback, priority),
    addFilter: (name, callback, priority) => filters.add(owner, name, callback, priority),
    on: (event, handler) => events.on(owner, event, handler),
  });

  return {
    ...forOwner(CORE_OWNER),
    forOwner,
    doAction: (name, ...args) => actions.run(name, args),
    applyFilters: (name, value, ...args) => filters.apply(name, value, args),
    traceFilters: (name, value, ...args) => filters.trace(name, value, args),
    emit: (event, payload, context) => events.emit(event, payload, context),
  };
}
