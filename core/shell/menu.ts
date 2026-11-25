// The app menu (DIRECTRICES 1.5, docs/design.md 11.1): entries of the slot `app.menu` — the
// core's Panel and Settings, and whatever enabled modules add — laid out by the shell in the
// sidebar, the mobile drawer, the command palette and the breadcrumbs. The slot registry already
// sorts the entries and drops those of disabled modules and those the actor may not open; this
// file turns them into menu items (which one is current: ./paths.ts). Pure logic, no React.
import type { CoreMessageKey } from "../i18n/keys";
import type { SlotComponent, SlotEntry, SlotRegistrar } from "../slots";

export interface MenuItem {
  /** Stable key: owner and href. */
  readonly id: string;
  readonly owner: string;
  readonly href: string;
  /** i18n key of the label. */
  readonly label: string;
  readonly section: "main" | "end";
  /** The entry's component: its icon. */
  readonly icon: SlotComponent;
}

/** Menu items of `entries` (already sorted and filtered), the main group first, then "end". */
export function menuItemsOf(entries: readonly SlotEntry[]): MenuItem[] {
  const items = entries.flatMap((entry): MenuItem[] =>
    entry.slot === "app.menu" && entry.link
      ? [
          {
            id: `${entry.owner}:${entry.link.href}`,
            owner: entry.owner,
            href: entry.link.href,
            label: entry.link.label,
            section: entry.link.section ?? "main",
            icon: entry.component,
          },
        ]
      : [],
  );
  const seen = new Set<string>();
  // Two entries for one path would both look current: the first (by priority) wins.
  const unique = items.filter((item) => !seen.has(item.href) && seen.add(item.href));
  return [
    ...unique.filter((item) => item.section === "main"),
    ...unique.filter((item) => item.section === "end"),
  ];
}

interface CoreMenuItem {
  readonly href: string;
  readonly label: CoreMessageKey;
  readonly section: "main" | "end";
  readonly priority: number;
  readonly icon: "LayoutDashboard" | "Settings";
}

/**
 * The core's own items. Settings has no permission: every person opens it (My profile); its
 * sections are filtered one by one (settings.sections).
 */
export const coreMenuItems: readonly CoreMenuItem[] = [
  {
    href: "/",
    label: "shell.menu.dashboard",
    section: "main",
    priority: 0,
    icon: "LayoutDashboard",
  },
  {
    href: "/settings",
    label: "shell.menu.settings",
    section: "end",
    priority: 100,
    icon: "Settings",
  },
];

/** Registers the core's items as the core; the icons load on first render (no React here). */
export function registerCoreMenu(slots: SlotRegistrar): void {
  for (const item of coreMenuItems) {
    slots.registerSlot(
      "app.menu",
      { lazy: async () => ({ default: (await import("lucide-react"))[item.icon] }) },
      {
        priority: item.priority,
        i18nKeys: [item.label],
        link: { href: item.href, label: item.label, section: item.section },
      },
    );
  }
}
