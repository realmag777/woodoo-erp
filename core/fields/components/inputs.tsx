"use client";

// Form inputs of the field type registry (DIRECTRICES 1.6, docs/design.md 11.4, 13.5): one input
// per type, the same for built-in and custom fields. Each validates on blur with the type's own
// rules (fields/validate.ts, the same the server applies) and shows localized messages; server
// errors arrive through <Form errors> under the field's key.
import { AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";

import { defaultLocale, isLocale } from "@/core/i18n/config";
import { Checkbox } from "@/core/ui/checkbox";
import { DatePicker } from "@/core/ui/date-picker";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/core/ui/field";
import { Input } from "@/core/ui/input";
import { SelectField } from "@/core/ui/select";
import { Switch } from "@/core/ui/switch";
import { Textarea } from "@/core/ui/textarea";

import { inputIssue } from "../check-input";
import type { ClientField } from "../client";
import { formatInput, type InputContext } from "../input";
import type { FieldTypeName } from "../types";

import { useDatePickerLabels } from "./date-picker-labels";

export interface FieldInputProps {
  readonly field: ClientField;
  /** Current stored value (canonical form). */
  readonly value: unknown;
  readonly context: InputContext;
  readonly disabled?: boolean;
  /**
   * Server errors of the field. Single-control fields get them through <Form errors>; a group
   * of checkboxes (multiple choice) shows them itself.
   */
  readonly errors?: readonly string[];
}

/** Client-side check of one field's input; null when valid (the server checks again). */
function useFieldValidator(field: ClientField, context: InputContext) {
  const t = useTranslations("validation");
  return (raw: unknown): string | null => {
    const issue = inputIssue(field, raw, context);
    // Dynamic key from the type's rules; every key exists in messages (tested).
    return issue ? t(issue.rule as never, issue.params as never) : null;
  };
}

function FieldShell({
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

function TextualInput({ field, value, context, disabled }: FieldInputProps) {
  const validate = useFieldValidator(field, context);
  const inputMode =
    field.type === "email"
      ? "email"
      : field.type === "phone"
        ? "tel"
        : field.type === "number" || field.type === "money" || field.type === "percent"
          ? "decimal"
          : undefined;
  const numeric = inputMode === "decimal";
  return (
    <FieldShell field={field} validate={validate}>
      <FieldLabel required={field.required}>{field.label}</FieldLabel>
      <Input
        type="text"
        inputMode={inputMode}
        autoComplete={field.type === "email" ? "email" : "off"}
        spellCheck={field.type === "text" || field.type === "longtext"}
        aria-required={field.required || undefined}
        defaultValue={formatInput(field, value, context)}
        disabled={disabled}
        className={numeric ? "text-end tabular-nums" : undefined}
      />
    </FieldShell>
  );
}

/** Dates and date-times: the locale's text plus the calendar (docs/design.md 1, 11.4). */
function DateInput({ field, value, context, disabled }: FieldInputProps) {
  const validate = useFieldValidator(field, context);
  const mode = field.type === "datetime" ? "datetime" : "date";
  const labels = useDatePickerLabels(field.label, mode);
  const locale = isLocale(context.locale) ? context.locale : defaultLocale;
  return (
    <FieldShell field={field} validate={validate}>
      <FieldLabel required={field.required}>{field.label}</FieldLabel>
      <DatePicker
        mode={mode}
        defaultText={formatInput(field, value, context)}
        locale={locale}
        timeZone={context.timeZone}
        labels={labels}
        aria-required={field.required || undefined}
        disabled={disabled}
      />
    </FieldShell>
  );
}

function LongTextInput({ field, value, context, disabled }: FieldInputProps) {
  const validate = useFieldValidator(field, context);
  return (
    <FieldShell field={field} validate={validate}>
      <FieldLabel required={field.required}>{field.label}</FieldLabel>
      <Textarea
        aria-required={field.required || undefined}
        defaultValue={formatInput(field, value, context)}
        disabled={disabled}
      />
    </FieldShell>
  );
}

function BooleanInput({ field, value, disabled }: FieldInputProps) {
  return (
    <Field name={field.key} data-field-key={field.key} className="min-w-0">
      <FieldLabel className="flex items-center gap-3">
        <Switch defaultChecked={value === true} disabled={disabled} />
        {field.label}
      </FieldLabel>
      {field.help ? <FieldDescription>{field.help}</FieldDescription> : null}
      <FieldError />
    </Field>
  );
}

function ChoiceInput({ field, value, context, disabled }: FieldInputProps) {
  const t = useTranslations("views.form");
  const validate = useFieldValidator(field, context);
  const base =
    field.type === "relation"
      ? (field.relationOptions ?? [])
      : "options" in field
        ? field.options
        : [];
  // An optional choice can be cleared: "" is read as empty.
  const options = field.required ? base : [{ value: "", label: t("none") }, ...base];
  return (
    <FieldShell field={field} validate={validate}>
      <SelectField
        label={
          <>
            {field.label}
            {field.required ? (
              <span aria-hidden="true" className="ms-0.5 text-danger">
                *
              </span>
            ) : null}
          </>
        }
        options={options}
        defaultValue={typeof value === "string" ? value : ""}
        disabled={disabled}
        triggerProps={{ "aria-required": field.required || undefined }}
      />
    </FieldShell>
  );
}

function MultiChoiceInput({ field, value, disabled, errors }: FieldInputProps) {
  const selected = new Set(Array.isArray(value) ? value.map(String) : []);
  const options = "options" in field ? field.options : [];
  const errorId = `${React.useId()}-error`;
  const invalid = (errors?.length ?? 0) > 0;
  return (
    <fieldset
      data-field-key={field.key}
      className="flex min-w-0 flex-col gap-1.5"
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? errorId : undefined}
    >
      <legend className="text-sm leading-5 font-medium text-foreground">
        {field.label}
        {field.required ? (
          <span aria-hidden="true" className="ms-0.5 text-danger">
            *
          </span>
        ) : null}
      </legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
        {options.map((option) => (
          <label key={option.value} className="flex items-center gap-2 text-sm">
            <Checkbox
              name={field.key}
              value={option.value}
              defaultChecked={selected.has(option.value)}
              disabled={disabled}
            />
            {option.label}
          </label>
        ))}
      </div>
      {field.help ? <p className="text-xs text-muted-foreground">{field.help}</p> : null}
      {invalid ? (
        <div id={errorId} className="flex items-start gap-1 text-xs text-danger">
          <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
          <span>{errors?.join(" ")}</span>
        </div>
      ) : null}
    </fieldset>
  );
}

/** The input component of each field type: every type has one (typecheck enforces it). */
export const fieldInputs: Readonly<Record<FieldTypeName, React.ComponentType<FieldInputProps>>> = {
  text: TextualInput,
  longtext: LongTextInput,
  email: TextualInput,
  phone: TextualInput,
  number: TextualInput,
  money: TextualInput,
  percent: TextualInput,
  date: DateInput,
  datetime: DateInput,
  boolean: BooleanInput,
  choice: ChoiceInput,
  multichoice: MultiChoiceInput,
  relation: ChoiceInput,
  tags: TextualInput,
};

export function FieldInput(props: FieldInputProps) {
  const Component = fieldInputs[props.field.type];
  return <Component {...props} />;
}
