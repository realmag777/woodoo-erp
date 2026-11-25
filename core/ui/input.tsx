// Text input (docs/design.md 2.3, 8.2, 13.5): Base UI Input, which is also a Field control, so
// inside <Field> it gets its label, description and error wiring (aria-describedby,
// aria-invalid) from the field. 40 px and 16 px text below 768 px (no iOS zoom), 36 px and
// 14 px from 768 px.
import { Input as InputPrimitive } from "@base-ui/react/input";
import type * as React from "react";

import { cn } from "@/core/lib/utils";

/** The input's look, for a plain <input> that must stay outside a Field (e.g. inside a popover). */
const inputClassName =
  "h-10 w-full min-w-0 rounded-md border border-input bg-card px-3 text-base text-foreground shadow-xs transition-colors duration-120 ease-standard placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger data-invalid:border-danger md:h-9 md:text-sm";

function Input({ className, ...props }: React.ComponentProps<typeof InputPrimitive>) {
  return <InputPrimitive data-slot="input" className={cn(inputClassName, className)} {...props} />;
}

export { Input, inputClassName };
