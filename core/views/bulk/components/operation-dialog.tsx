"use client";

// The form of a bulk operation (docs/design.md 3.6): the field, and what the operation needs —
// a new value (the field type's own parsing and rules), an amount or a percentage, a price
// ending, the field to copy from (only compatible ones), the text to find and its replacement.
// "Preview" hands the operation to the page, which asks the server for the preview (3.7).
import { useTranslations } from "next-intl";
import * as React from "react";

import {
  compatible,
  operationsFor,
  roundingEndings,
  type BulkOperation,
  type BulkOperationKind,
  type RoundingEnding,
} from "@/core/changes/bulk-ops";
import { inputIssue } from "@/core/fields/check-input";
import type { ClientField } from "@/core/fields/client";
import { parseInput, parseLocaleNumber, UNREADABLE, type InputContext } from "@/core/fields/input";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { inputClassName } from "@/core/ui/input";

type T = (key: string, values?: Record<string, string | number>) => string;

/** The menu's operations: adjusting splits into amount and percentage. */
export type OperationChoice = "set" | "amount" | "percent" | "round" | "copy" | "replace";

export const operationChoices: readonly OperationChoice[] = [
  "set",
  "amount",
  "percent",
  "round",
  "copy",
  "replace",
];

const kindOf = (choice: OperationChoice): BulkOperationKind =>
  choice === "amount" || choice === "percent" ? "adjust" : choice;

/** The fields a choice may change, among the editable columns. */
export function fieldsFor(
  choice: OperationChoice,
  editable: readonly ClientField[],
  all: readonly ClientField[],
): ClientField[] {
  return editable.filter((field) => {
    if (!operationsFor(field).includes(kindOf(choice))) return false;
    return choice !== "copy" || all.some((from) => compatible(from, field));
  });
}

const selectClass = inputClassName;

export function OperationDialog({
  choice,
  editable,
  all,
  selection,
  input,
  onPreview,
  onClose,
}: {
  /** Null: closed. */
  readonly choice: OperationChoice | null;
  /** The fields the operation may change (the grid's editable columns). */
  readonly editable: readonly ClientField[];
  /** Every field the person sees (copy sources). */
  readonly all: readonly ClientField[];
  /** What the operation applies to, in words. */
  readonly selection: string;
  readonly input: InputContext;
  readonly onPreview: (operation: BulkOperation) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations("views.bulk") as unknown as T;
  const tv = useTranslations("validation") as unknown as T;
  const tc = useTranslations("common") as unknown as T;
  const fields = choice ? fieldsFor(choice, editable, all) : [];
  const [fieldKey, setFieldKey] = React.useState("");
  const [value, setValue] = React.useState("");
  const [flag, setFlag] = React.useState(false);
  const [from, setFrom] = React.useState("");
  const [find, setFind] = React.useState("");
  const [replace, setReplace] = React.useState("");
  const [ending, setEnding] = React.useState<RoundingEnding>("99");
  const [error, setError] = React.useState<string | null>(null);
  // A new operation starts empty, on its first field.
  const [opened, setOpened] = React.useState<OperationChoice | null>(null);
  if (opened !== choice) {
    setOpened(choice);
    setFieldKey(fields[0]?.key ?? "");
    setValue("");
    setFlag(false);
    setFrom("");
    setFind("");
    setReplace("");
    setEnding("99");
    setError(null);
  }
  const field = fields.find((candidate) => candidate.key === fieldKey);
  const sources = field ? all.filter((candidate) => compatible(candidate, field)) : [];

  function build(): BulkOperation | string {
    if (!field) return t("errors.field");
    switch (choice) {
      case "set": {
        if (field.type === "boolean") return { op: "set", field: field.key, value: flag };
        const issue = inputIssue(field, value, input);
        if (issue) return tv(issue.rule, issue.params as Record<string, number>);
        const parsed = parseInput(field, value, input);
        if (parsed === UNREADABLE) return t("errors.value");
        return { op: "set", field: field.key, value: parsed as never };
      }
      case "amount":
      case "percent": {
        const number = parseLocaleNumber(value.trim(), input.locale);
        if (number === null || number === 0) return t("errors.value");
        const amount =
          choice === "amount" && field.type === "money" ? Math.round(number * 100) : number;
        return {
          op: "adjust",
          field: field.key,
          by: choice === "amount" ? "amount" : "percent",
          amount,
        };
      }
      case "round":
        return { op: "round", field: field.key, ending };
      case "copy":
        return from ? { op: "copy", from, to: field.key } : t("dialog.noCompatible");
      case "replace":
        return find
          ? { op: "replace", field: field.key, find, replace, caseSensitive: flag }
          : t("errors.value");
      default:
        return t("errors.field");
    }
  }

  const options =
    field && (field.type === "choice" || field.type === "relation")
      ? field.type === "choice"
        ? field.options
        : (field.relationOptions ?? [])
      : null;

  return (
    <Dialog open={choice !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent closeLabel={tc("close")} className="md:max-w-[520px]">
        <DialogTitle>{choice ? t(`ops.${choice}`) : ""}</DialogTitle>
        <DialogDescription>{t("dialog.appliesTo", { selection })}</DialogDescription>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const result = build();
            if (typeof result === "string") {
              setError(result);
              return;
            }
            setError(null);
            onPreview(result);
          }}
        >
          {error ? <Alert variant="danger">{error}</Alert> : null}
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t("dialog.field")}
            <select
              className={selectClass}
              value={fieldKey}
              onChange={(event) => {
                setFieldKey(event.target.value);
                setValue("");
                setFrom("");
              }}
            >
              {fields.map((candidate) => (
                <option key={candidate.key} value={candidate.key}>
                  {candidate.label}
                </option>
              ))}
            </select>
          </label>
          {choice === "set" && field ? (
            field.type === "boolean" ? (
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={flag}
                  onChange={(event) => setFlag(event.target.checked)}
                  className="size-4 accent-primary"
                />
                {field.label}
              </label>
            ) : options ? (
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {t("dialog.value")}
                <select
                  className={selectClass}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                >
                  <option value="">—</option>
                  {options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {t("dialog.value")}
                <input
                  className={inputClassName}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  autoComplete="off"
                />
              </label>
            )
          ) : null}
          {choice === "amount" || choice === "percent" ? (
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              {choice === "amount" ? t("dialog.amount") : t("dialog.percent")}
              <input
                className={inputClassName}
                value={value}
                inputMode="decimal"
                autoComplete="off"
                onChange={(event) => setValue(event.target.value)}
              />
            </label>
          ) : null}
          {choice === "round" ? (
            <>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {t("dialog.ending")}
                <select
                  className={selectClass}
                  value={ending}
                  onChange={(event) => setEnding(event.target.value as RoundingEnding)}
                >
                  {roundingEndings.map((option) => (
                    <option key={option} value={option}>
                      {t(`endings.${option}`)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-xs text-muted-foreground">{t("dialog.roundHelp")}</p>
            </>
          ) : null}
          {choice === "copy" ? (
            sources.length > 0 ? (
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {t("dialog.from")}
                <select
                  className={selectClass}
                  value={from}
                  onChange={(event) => setFrom(event.target.value)}
                >
                  <option value="">—</option>
                  {sources.map((source) => (
                    <option key={source.key} value={source.key}>
                      {source.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="text-sm text-muted-foreground">{t("dialog.noCompatible")}</p>
            )
          ) : null}
          {choice === "replace" ? (
            <>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {t("dialog.find")}
                <input
                  className={inputClassName}
                  value={find}
                  onChange={(event) => setFind(event.target.value)}
                  autoComplete="off"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {t("dialog.replace")}
                <input
                  className={inputClassName}
                  value={replace}
                  onChange={(event) => setReplace(event.target.value)}
                  autoComplete="off"
                />
              </label>
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={flag}
                  onChange={(event) => setFlag(event.target.checked)}
                  className="size-4 accent-primary"
                />
                {t("dialog.caseSensitive")}
              </label>
            </>
          ) : null}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("dialog.cancel")}
            </Button>
            <Button type="submit">{t("dialog.preview")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
