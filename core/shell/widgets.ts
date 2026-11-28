// The core's own dashboard widgets (slot `dashboard.widgets`, docs/design.md 11.6): "Recent
// operations", for the people who read the audit log. Registered as the core, after the modules'
// KPIs and lists, as a full-width row; the component loads on first render (no React here).
import { AUDIT_CAPABILITY } from "../audit/service";
import type { SlotRegistrar } from "../slots";

export const RECENT_OPERATIONS_PRIORITY = 90;

export function registerCoreWidgets(slots: SlotRegistrar): void {
  slots.registerSlot(
    "dashboard.widgets",
    {
      lazy: async () => ({
        default: (await import("../audit/components/recent-operations-widget"))
          .RecentOperationsWidget,
      }),
    },
    {
      priority: RECENT_OPERATIONS_PRIORITY,
      permission: { subject: AUDIT_CAPABILITY, level: "write" },
      // A list the full width of the grid: its lines name a person or a key, a time and a count.
      span: 12,
    },
  );
}
