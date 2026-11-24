// UI slot registry (DIRECTRICES 1.5): modules put components into named places of the core
// UI. It records and selects entries only; rendering comes with the app shell (2.7).
import type { ComponentType } from "react";

import { CoreError } from "../errors";
import { DEFAULT_PRIORITY, EntryLists } from "../hooks/entries";
import { CORE_OWNER, type OwnerEnabled } from "../hooks/registry";
import type { Permission, PermissionChecker } from "../permissions/types";

import { isSlotName, type SlotName } from "./names";

// Props differ per slot and are fixed when slots are rendered (2.7). A component of any props
// is assignable to ComponentType<never>.
export type SlotComponentType = ComponentType<never>;

/** A component loaded on first render, e.g. `{ lazy: () => import("./widget") }`. */
export interface LazySlotComponent {
  readonly lazy: () => Promise<{ default: SlotComponentType }>;
}

export type SlotComponent = SlotComponentType | LazySlotComponent;

export interface SlotOptions {
  /** Lower comes first; default 10. */
  readonly priority?: number;
  /** Shown only to users who have this permission. */
  readonly permission?: Permission;
  /**
   * The i18n keys the entry renders (its label, description…), as `<namespace>.<key>`: the core's
   * catalog for the core, `<module id>.<key>` in the module's own catalog. A test checks that
   * every one exists in every language (DIRECTRICES 4.2). Required for the slots whose entries
   * are text the core lays out (`settings.sections`).
   */
  readonly i18nKeys?: readonly string[];
}

/** Slots whose entries must list their i18n keys. */
export const slotsWithKeys: readonly SlotName[] = ["settings.sections"];

export interface SlotEntry {
  readonly slot: SlotName;
  readonly owner: string;
  readonly component: SlotComponent;
  readonly priority: number;
  readonly permission?: Permission;
  readonly i18nKeys?: readonly string[];
}

export interface SlotRegistrar {
  registerSlot(slot: SlotName, component: SlotComponent, options?: SlotOptions): void;
}

/** The slot registry. Its own `registerSlot` registers as the core. */
export interface Slots<Ctx> extends SlotRegistrar {
  /** Registration tagged with `owner`; the module registry hands one to each module. */
  forOwner(owner: string): SlotRegistrar;
  /**
   * Entries of `slot` sorted by priority (equal priority: registration order), without those
   * of disabled owners and those whose permission `ctx` lacks.
   */
  getSlotEntries(slot: SlotName, ctx: Ctx): Promise<SlotEntry[]>;
  /** Every registered entry of every slot and owner, whatever the permission (checks, tooling). */
  listEntries(): SlotEntry[];
}

export interface SlotsOptions<Ctx> {
  readonly permissions: PermissionChecker<Ctx>;
  /** Default: every owner is enabled. */
  readonly isEnabled?: OwnerEnabled;
}

export function createSlots<Ctx>(options: SlotsOptions<Ctx>): Slots<Ctx> {
  const ownerEnabled = options.isEnabled ?? (() => true);
  // The core is never disabled.
  const isEnabled: OwnerEnabled = (owner) => owner === CORE_OWNER || ownerEnabled(owner);
  const lists = new EntryLists<SlotEntry>();

  const forOwner = (owner: string): SlotRegistrar => ({
    registerSlot(slot, component, { priority = DEFAULT_PRIORITY, permission, i18nKeys } = {}) {
      if (!isSlotName(slot)) {
        throw new CoreError("slot_invalid_name", "errors.slots.invalidName", { slot });
      }
      if (slotsWithKeys.includes(slot) && (i18nKeys ?? []).length === 0) {
        throw new CoreError("slot_keys_required", "errors.slots.keysRequired", { slot });
      }
      lists.add(slot, owner, priority, {
        slot,
        owner,
        component,
        priority,
        ...(permission ? { permission } : {}),
        ...(i18nKeys ? { i18nKeys: [...i18nKeys] } : {}),
      });
    },
  });

  return {
    ...forOwner(CORE_OWNER),
    forOwner,
    async getSlotEntries(slot, ctx) {
      const entries = lists.active(slot, isEnabled);
      const allowed = await Promise.all(
        entries.map((entry) =>
          entry.permission ? options.permissions.can(ctx, entry.permission) : true,
        ),
      );
      return entries.filter((_, index) => allowed[index]);
    },
    listEntries: () => lists.all(),
  };
}
