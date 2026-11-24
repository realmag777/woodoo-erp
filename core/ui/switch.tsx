"use client";

// Yes/no in forms (docs/design.md 2.3): Base UI Switch with our tokens. The visible track is
// 36 × 20 px; the hit area grows to 40 px below 768 px (8.2) through padding.
import { Switch as SwitchPrimitive } from "@base-ui/react/switch";

import { cn } from "@/core/lib/utils";

function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-input bg-muted p-0.5 transition-colors duration-120 ease-standard focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-checked:border-primary data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-60",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="size-3.5 rounded-full bg-card shadow-xs transition-transform duration-120 ease-standard data-checked:translate-x-4 data-checked:bg-primary-foreground" />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
