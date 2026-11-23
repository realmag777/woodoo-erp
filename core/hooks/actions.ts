// Actions: side effects run in order (DIRECTRICES 1.4).
import { DEFAULT_PRIORITY, EntryLists } from "./entries";
import type { ActionArgs, ActionName, OwnerEnabled } from "./registry";

export type ActionCallback<N extends ActionName> = (...args: ActionArgs<N>) => void | Promise<void>;

type StoredAction = (...args: readonly unknown[]) => void | Promise<void>;

export interface Actions {
  add<N extends ActionName>(
    owner: string,
    name: N,
    callback: ActionCallback<N>,
    priority?: number,
  ): void;
  /**
   * Runs the enabled callbacks one after another, awaiting each. The first callback that
   * throws stops the run and the error propagates to the caller, whose transaction then rolls
   * back; nothing is swallowed.
   */
  run<N extends ActionName>(name: N, args: ActionArgs<N>): Promise<void>;
}

export function createActions(isEnabled: OwnerEnabled): Actions {
  const lists = new EntryLists<StoredAction>();

  return {
    add(owner, name, callback, priority = DEFAULT_PRIORITY) {
      // Stored untyped; `run` passes the arguments typed for the same name.
      lists.add(name, owner, priority, callback as StoredAction);
    },
    async run(name, args) {
      // ActionArgs is always a tuple; TypeScript cannot see that through the generic name.
      const values = args as readonly unknown[];
      for (const callback of lists.active(name, isEnabled)) {
        await callback(...values);
      }
    },
  };
}
