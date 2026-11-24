// Callout for messages that belong to a form or a page section (docs/design.md 12, 13.5):
// soft background, matching text colour, an icon so the state is not colour-only. Errors use
// role="alert" (announced at once); the rest role="status".
import { cva, type VariantProps } from "class-variance-authority";
import { AlertCircle, Check, Info, TriangleAlert } from "lucide-react";
import type * as React from "react";

import { cn } from "@/core/lib/utils";

const alertVariants = cva(
  "flex items-start gap-2 rounded-md border px-3 py-2.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  {
    variants: {
      variant: {
        danger: "border-danger/40 bg-danger-soft text-danger",
        success: "border-success/40 bg-success-soft text-success",
        warning: "border-warning/40 bg-warning-soft text-warning",
        info: "border-info/40 bg-info-soft text-info",
      },
    },
    defaultVariants: { variant: "info" },
  },
);

type AlertVariant = NonNullable<VariantProps<typeof alertVariants>["variant"]>;

const icons: Record<AlertVariant, React.ComponentType<{ className?: string }>> = {
  danger: AlertCircle,
  success: Check,
  warning: TriangleAlert,
  info: Info,
};

function Alert({
  className,
  variant = "info",
  children,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  const tone = variant ?? "info";
  const Icon = icons[tone];
  return (
    <div
      data-slot="alert"
      role={tone === "danger" ? "alert" : "status"}
      className={cn(alertVariants({ variant: tone }), className)}
      {...props}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export { Alert, type AlertVariant };
