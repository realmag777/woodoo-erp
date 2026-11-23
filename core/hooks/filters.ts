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
  };
}
