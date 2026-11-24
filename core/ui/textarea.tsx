// Multi-line text (docs/design.md 2.3, 8.2): same borders, focus and error states as Input, 16 px
// text below 768 px. A plain textarea is a Field control through Base UI's Field.Control render.
import { Field as FieldPrimitive } from "@base-ui/react/field";
import type * as React from "react";

import { cn } from "@/core/lib/utils";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <FieldPrimitive.Control
      render={
        <textarea
          data-slot="textarea"
          className={cn(
            "min-h-24 w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-base text-foreground shadow-xs transition-colors duration-120 ease-standard placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger data-invalid:border-danger md:text-sm",
            className,
          )}
          {...props}
        />
      }
    />
  );
}

export { Textarea };
