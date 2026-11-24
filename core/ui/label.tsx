// Plain label for controls outside a <Field> (docs/design.md 11.4: text-sm 500, above the input).
import type * as React from "react";

import { cn } from "@/core/lib/utils";

function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    <label
      data-slot="label"
      className={cn("text-sm leading-5 font-medium text-foreground", className)}
      {...props}
    />
  );
}

export { Label };
