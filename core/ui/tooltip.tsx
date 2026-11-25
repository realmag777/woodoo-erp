"use client";

// Tooltip (docs/design.md 2.3, 9, 13.6): Base UI Tooltip, 500 ms delay, opens on keyboard focus
// too. Never the only place for information: the trigger has the same text as its accessible
// name (an icon button's aria-label, a collapsed sidebar link's label).
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import type * as React from "react";

import { cn } from "@/core/lib/utils";

function TooltipProvider(props: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider delay={500} {...props} />;
}

/** `children` is the trigger element (rendered as-is, with the tooltip wiring merged in). */
function Tooltip({
  label,
  side = "bottom",
  disabled,
  children,
  className,
}: {
  label: string;
  side?: TooltipPrimitive.Positioner.Props["side"];
  disabled?: boolean;
  children: React.ReactElement<Record<string, unknown>>;
  className?: string;
}) {
  return (
    <TooltipPrimitive.Root disabled={disabled ?? false}>
      <TooltipPrimitive.Trigger render={children} delay={500} />
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner className="z-60" side={side} sideOffset={6}>
          <TooltipPrimitive.Popup
            className={cn(
              "max-w-64 origin-(--transform-origin) rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-md transition-[scale,opacity] duration-180 ease-standard data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0",
              className,
            )}
          >
            {label}
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export { Tooltip, TooltipProvider };
