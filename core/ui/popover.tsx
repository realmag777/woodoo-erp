"use client";

// Popover (docs/design.md 2.3, 8.5): Base UI Popover with our tokens; used on screens from
// 768 px (filters). Escape closes it and returns focus to the trigger.
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";

import { cn } from "@/core/lib/utils";

const Popover = PopoverPrimitive.Root;
const PopoverTrigger = PopoverPrimitive.Trigger;
const PopoverClose = PopoverPrimitive.Close;

function PopoverContent({
  className,
  align = "start",
  anchor,
  ...props
}: PopoverPrimitive.Popup.Props & {
  align?: PopoverPrimitive.Positioner.Props["align"];
  /** Positions the popup against this element instead of a PopoverTrigger (e.g. a shared button). */
  anchor?: PopoverPrimitive.Positioner.Props["anchor"];
}) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        className="z-60 outline-none"
        sideOffset={6}
        align={align}
        {...(anchor ? { anchor } : {})}
      >
        <PopoverPrimitive.Popup
          data-slot="popover"
          className={cn(
            "flex max-h-(--available-height) w-96 max-w-[calc(100vw-2rem)] origin-(--transform-origin) flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-md transition-[scale,opacity] duration-180 ease-standard outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0",
            className,
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

function PopoverTitle({ className, ...props }: PopoverPrimitive.Title.Props) {
  return <PopoverPrimitive.Title className={cn("text-sm font-semibold", className)} {...props} />;
}

export { Popover, PopoverClose, PopoverContent, PopoverTitle, PopoverTrigger };
