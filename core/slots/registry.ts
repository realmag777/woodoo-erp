// UI slot registry (DIRECTRICES 1.5): modules put components into named places of the core
// UI. It records and selects entries only; the app shell (2.7) renders them.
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

/**
 * Where an `app.menu` entry leads. The core lays it out in the sidebar, the mobile drawer, the
 * command palette and the breadcrumbs, so it is data, not markup; the entry's component is its
 * icon (rendered with a `className`, e.g. a lucide icon).
 */
export interface SlotLink {
  /** An on-site path ("/crm/contacts"); never another origin. */
  readonly href: string;
  /** i18n key of the label (also listed in `i18nKeys`). */
  readonly label: string;
  /** "main" (default): the top group of the sidebar; "end": the bottom group (Settings). */
  readonly section?: "main" | "end";
}

/**
 * A tab of a record page (`record.<subject>.tabs`, docs/design.md 11.3): the core lays out its
 * link (`?tab=<id>`) after "Details", and renders the entry's component as the tab's content
 * when it is the current one.
 */
export interface SlotTab {
  /** ^[a-z][a-z0-9-]{0,39}$, unique on the page; "details" and "activity" are the core's. */
  readonly id: string;
  /** i18n key of the label (also listed in `i18nKeys`). */
  readonly label: string;
  /**
   * Shown only on records whose field holds this value (a company's "People", C06): a plain
   * value comparison, read from the record the page shows.
   */
  readonly when?: { readonly field: string; readonly equals: string };
}

const tabIdPattern = /^[a-z][a-z0-9-]{0,39}$/;
const reservedTabIds: readonly string[] = ["details", "activity"];

/** Whether `slot` is a record page's tab slot. */
export function isTabSlot(slot: string): boolean {
  return slot.startsWith("record.") && slot.endsWith(".tabs");
}

/** Columns a `dashboard.widgets` entry spans at ≥ 1024 px (docs/design.md 11.6). */
export type WidgetSpan = 3 | 6 | 12;

export interface SlotOptions {
  /** Lower comes first; default 10. */
  readonly priority?: number;
  /** Shown only to users who have this permission. */
  readonly permission?: Permission;
  /**
   * The i18n keys the entry renders (its label, description…), as `<namespace>.<key>`: the core's
   * catalog for the core, `<module id>.<key>` in the module's own catalog. A test checks that
   * every one exists in every language (DIRECTRICES 4.2). Required for the slots whose entries
   * are text the core lays out (`settings.sections`, `app.menu`).
   */
  readonly i18nKeys?: readonly string[];
  /** Required for `app.menu` entries (see SlotLink); ignored elsewhere. */
  readonly link?: SlotLink;
  /** `dashboard.widgets` only: grid columns at ≥ 1024 px, default 3 (a KPI). */
  readonly span?: WidgetSpan;
  /** Required for `record.<subject>.tabs` entries (see SlotTab); ignored elsewhere. */
  readonly tab?: SlotTab;
}

/** Slots whose entries must list their i18n keys. */
export const slotsWithKeys: readonly SlotName[] = ["settings.sections", "app.menu"];

/** Slots whose entries must carry a link (the core lays them out as navigation). */
export const slotsWithLinks: readonly SlotName[] = ["app.menu"];

// An on-site path: starts with one "/" (not "//", which a browser reads as another host), no
// backslash, no scheme, no whitespace or control character.
const onSitePath = /^\/(?![/\\])[^\s\\\u0000-\u001f\u007f]*$/;
const pathBase = "http://woodoo.invalid";

/**
 * Whether `href` is a path on this site (not another origin, not a script URL). Checked before
 * and after URL normalisation: resolving dot segments can make a new "//" ("/.//evil" →
 * "//evil"), the same hardening as the sign-in `next` path (core/auth/next-path.ts).
 */
export function isOnSitePath(href: string): boolean {
  if (href.length > 512 || !onSitePath.test(href)) return false;
  let url: URL;
  try {
    url = new URL(href, pathBase);
  } catch {
    return false;
  }
  return url.origin === pathBase && onSitePath.test(`${url.pathname}${url.search}${url.hash}`);
}

export interface SlotEntry {
  readonly slot: SlotName;
  readonly owner: string;
  readonly component: SlotComponent;
  readonly priority: number;
  readonly permission?: Permission;
  readonly i18nKeys?: readonly string[];
  readonly link?: SlotLink;
  readonly span?: WidgetSpan;
  readonly tab?: SlotTab;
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
    registerSlot(
      slot,
      component,
      { priority = DEFAULT_PRIORITY, permission, i18nKeys, link, span, tab } = {},
    ) {
      if (!isSlotName(slot)) {
        throw new CoreError("slot_invalid_name", "errors.slots.invalidName", { slot });
      }
      if (slotsWithKeys.includes(slot) && (i18nKeys ?? []).length === 0) {
        throw new CoreError("slot_keys_required", "errors.slots.keysRequired", { slot });
      }
      const linked = slotsWithLinks.includes(slot);
      if (linked && (!link || !isOnSitePath(link.href) || !(i18nKeys ?? []).includes(link.label))) {
        throw new CoreError("slot_link_invalid", "errors.slots.linkInvalid", { slot });
      }
      const tabbed = isTabSlot(slot);
      if (
        tabbed &&
        (!tab ||
          !tabIdPattern.test(tab.id) ||
          reservedTabIds.includes(tab.id) ||
          !(i18nKeys ?? []).includes(tab.label))
      ) {
        throw new CoreError("slot_tab_invalid", "errors.slots.tabInvalid", { slot });
      }
      lists.add(slot, owner, priority, {
        slot,
        owner,
        component,
        priority,
        ...(permission ? { permission } : {}),
        ...(i18nKeys ? { i18nKeys: [...i18nKeys] } : {}),
        ...(linked && link
          ? { link: { href: link.href, label: link.label, section: link.section ?? "main" } }
          : {}),
        ...(slot === "dashboard.widgets" && span ? { span } : {}),
        ...(tabbed && tab
          ? {
              tab: {
                id: tab.id,
                label: tab.label,
                ...(tab.when ? { when: { field: tab.when.field, equals: tab.when.equals } } : {}),
              },
            }
          : {}),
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
