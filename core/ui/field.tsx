"use client";

// Form and field parts (docs/design.md 1 "Forms", 11.4, 13.5) on Base UI Form / Field: the label,
// description and error of a field are wired to its control by Base UI (aria-describedby,
// aria-invalid, data-invalid), server errors arrive through <Form errors>, and on submit with
// errors Base UI focuses the first invalid control.
//
// Validation messages come from i18n through each field's `validate` (Zod on the client, the same
// schema again on the server). Controls carry no native constraints (`required`, `type="email"`),
// because the browser would then show its own messages in the browser's language.
import { Field as FieldPrimitive } from "@base-ui/react/field";
import { Form as FormPrimitive } from "@base-ui/react/form";
import { AlertCircle } from "lucide-react";
import type * as React from "react";

import { cn } from "@/core/lib/utils";

function Form({ className, ...props }: FormPrimitive.Props) {
  return (
    <FormPrimitive data-slot="form" className={cn("flex flex-col gap-4", className)} {...props} />
  );
}

function Field({ className, ...props }: FieldPrimitive.Root.Props) {
  return (
    <FieldPrimitive.Root
      data-slot="field"
      className={cn("flex flex-col gap-1.5", className)}
      {...props}
    />
  );
}

/** Label above the control; `required` adds the `*` suffix (hidden from screen readers). */
function FieldLabel({
  className,
  children,
  required = false,
  ...props
}: FieldPrimitive.Label.Props & { required?: boolean }) {
  return (
    <FieldPrimitive.Label
      data-slot="field-label"
      className={cn("text-sm leading-5 font-medium text-foreground", className)}
      {...props}
    >
      {children}
      {required ? (
        <span aria-hidden="true" className="ms-0.5 text-danger">
          *
        </span>
      ) : null}
    </FieldPrimitive.Label>
  );
}

function FieldDescription({ className, ...props }: FieldPrimitive.Description.Props) {
  return (
    <FieldPrimitive.Description
      data-slot="field-description"
      className={cn("text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

/** The field's error, shown when it is invalid: from `validate` or from <Form errors>. */
function FieldError({ className, ...props }: FieldPrimitive.Error.Props) {
  return (
    <FieldPrimitive.Error
      data-slot="field-error"
      className={cn("flex items-start gap-1 text-xs text-danger", className)}
      render={(errorProps: React.ComponentProps<"div">) => {
        const { children, ...rest } = errorProps;
        return (
          <div {...rest}>
            <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
            <span>{children}</span>
          </div>
        );
      }}
      {...props}
    />
  );
}

export { Field, FieldDescription, FieldError, FieldLabel, Form };
