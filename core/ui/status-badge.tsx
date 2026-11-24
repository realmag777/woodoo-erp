// Status badge (docs/design.md 6.4): pill, 20 px high, a dot in the text colour before the label,
// so status is never colour-only. Tones are the nine status palettes.
import { cva } from "class-variance-authority";
import type * as React from "react";

import type { StatusTone } from "@/core/fields/types";
import { cn } from "@/core/lib/utils";

const badgeVariants = cva(
  "inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap",
  {
    variants: {
      tone: {
        draft: "bg-status-draft-bg text-status-draft-fg",
        sent: "bg-status-sent-bg text-status-sent-fg",
        confirmed: "bg-status-confirmed-bg text-status-confirmed-fg",
        "partially-delivered":
          "bg-status-partially-delivered-bg text-status-partially-delivered-fg",
        delivered: "bg-status-delivered-bg text-status-delivered-fg",
        issued: "bg-status-issued-bg text-status-issued-fg",
        paid: "bg-status-paid-bg text-status-paid-fg",
        overdue: "bg-status-overdue-bg text-status-overdue-fg",
        cancelled: "bg-status-cancelled-bg text-status-cancelled-fg",
      } satisfies Record<StatusTone, string>,
    },
    defaultVariants: { tone: "draft" },
  },
);

function StatusBadge({
  tone = "draft",
  className,
  children,
  ...props
}: React.ComponentProps<"span"> & { tone?: StatusTone }) {
  return (
    <span data-slot="status-badge" className={cn(badgeVariants({ tone }), className)} {...props}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}

export { StatusBadge };
