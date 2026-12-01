"use client";

// The frame every field input shares (DIRECTRICES 1.6, docs/design.md 13.5): the Base UI Field
// with the field's key, its help text and its error, and the client check of what was typed —
// the type's own rules (fields/validate.ts), the same the server applies — in the person's
// language.
import { useTranslations } from "next-intl";
import type * as React from "react";

import { Field, FieldDescription, FieldError } from "@/core/ui/field";

import { inputIssue } from "../check-input";
import type { ClientField } from "../client";
import type { InputContext } from "../input";

/** Client-side check of one field's input; null when valid (the server checks again). */
export function useFieldValidator(field: ClientField, context: InputContext) {
  const t = useTranslations("validation");
  return (raw: unknown): string | null => {
    const issue = inputIssue(field, raw, context);
    // Dynamic key from the type's rules; every key exists in messages (tested).
    return issue ? t(issue.rule as never, issue.params as never) : null;
  };
}

export function FieldShell({
  field,
  validate,
  children,
}: {
  field: ClientField;
  validate?: (value: unknown) => string | null;
  children: React.ReactNode;
}) {
  return (
    <Field name={field.key} validate={validate} data-field-key={field.key} className="min-w-0">
      {children}
      {field.help ? <FieldDescription>{field.help}</FieldDescription> : null}
      <FieldError />
    </Field>
  );
}
