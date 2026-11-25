// Ordered, owner-tagged lists shared by actions, filters, events and UI slots.
import { CoreError } from "../errors";

import type { OwnerEnabled } from "./registry";

export const DEFAULT_PRIORITY = 10;

export function checkPriority(priority: number): number {
  if (!Number.isFinite(priority)) {
    throw new CoreError("hook_invalid_priority", "errors.hooks.invalidPriority", {
      priority: String(priority),
    });
  }
  return priority;
}

interface Entry<Item> {
  readonly owner: string;
  readonly priority: number;
  readonly item: Item;
}

/** Items by name, kept sorted: lower priority first, equal priority in registration order. */
export class EntryLists<Item> {
  private readonly lists = new Map<string, Entry<Item>[]>();

  add(name: string, owner: string, priority: number, item: Item): void {
    const entry = { owner, priority: checkPriority(priority), item };
    const list = this.lists.get(name) ?? [];
    // Insert after every entry with the same or a lower priority: keeps registration order.
    const index = list.findIndex((existing) => existing.priority > entry.priority);
    list.splice(index === -1 ? list.length : index, 0, entry);
    this.lists.set(name, list);
  }

  /** Every item of every name and owner. */
  all(): Item[] {
    return [...this.lists.values()].flatMap((list) => list.map((entry) => entry.item));
  }

  /**
   * A snapshot of the items of enabled owners. Items added while a dispatch runs take effect
   * from the next dispatch.
   */
  active(name: string, isEnabled: OwnerEnabled): Item[] {
    return this.activeWithOwners(name, isEnabled).map((entry) => entry.item);
  }

  /** Like `active`, with each item's owner. */
  activeWithOwners(name: string, isEnabled: OwnerEnabled): { owner: string; item: Item }[] {
    return (this.lists.get(name) ?? [])
      .filter((entry) => isEnabled(entry.owner))
      .map((entry) => ({ owner: entry.owner, item: entry.item }));
  }
}
