// Filters: each callback receives the value returned by the previous one (DIRECTRICES 1.4).
import { DEFAULT_PRIORITY, EntryLists } from "./entries";
import type { FilterArgs, FilterName, FilterValue, OwnerEnabled } from "./registry";

export type FilterCallback<N extends FilterName> = (
  value: FilterValue<N>,
  ...args: FilterArgs<N>
) => FilterValue<N> | Promise<FilterValue<N>>;

type StoredFilter = (value: unknown, ...args: readonly unknown[]) => unknown;

export interface Filters {
  add<N extends FilterName>(
    owner: string,
    name: N,
    callback: FilterCallback<N>,
    priority?: number,
  ): void;
  /**
   * Chains the enabled callbacks in order, awaiting each. A callback that throws stops the
   * chain and the error propagates to the caller.
   */
  apply<N extends FilterName>(
    name: N,
    value: FilterValue<N>,
    args: FilterArgs<N>,
  ): Promise<FilterValue<N>>;
  /**
   * Like `apply`, and also the value after each callback with the owner that registered it, so
   * the caller can tell who contributed what (e.g. timeline entries, whose keys must be their
   * owner's).
   */
  trace<N extends FilterName>(
    name: N,
    value: FilterValue<N>,
    args: FilterArgs<N>,
  ): Promise<FilterTrace<N>>;
}

/** The result of a filter and the value after each owner's callback, in order. */
export interface FilterTrace<N extends FilterName> {
  readonly value: FilterValue<N>;
  readonly steps: readonly { readonly owner: string; readonly value: FilterValue<N> }[];
}

export function createFilters(isEnabled: OwnerEnabled): Filters {
  const lists = new EntryLists<StoredFilter>();

  return {
    add(owner, name, callback, priority = DEFAULT_PRIORITY) {
      // Stored untyped; `apply` passes value and arguments typed for the same name.
      lists.add(name, owner, priority, callback as StoredFilter);
    },
    async apply(name, value, args) {
      let current: unknown = value;
      for (const callback of lists.active(name, isEnabled)) {
        current = await callback(current, ...args);
      }
      return current as FilterValue<typeof name>;
    },
    async trace(name, value, args) {
      let current: unknown = value;
      const steps: { owner: string; value: FilterValue<typeof name> }[] = [];
      for (const { owner, item } of lists.activeWithOwners(name, isEnabled)) {
        current = await item(current, ...args);
        // A snapshot of a list: a later callback that mutates the same array in place cannot
        // change what this step returned.
        const snapshot = Array.isArray(current) ? [...(current as unknown[])] : current;
        steps.push({ owner, value: snapshot as FilterValue<typeof name> });
      }
      return { value: current as FilterValue<typeof name>, steps };
    },
  };
}
