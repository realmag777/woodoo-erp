"use client";

// Tax rates (DIRECTRICES 9.1, docs/design.md 11.8, 13.5): one card per rate — its name in each
// enabled language, the percentage and the default choice — plus add and remove. The whole list
// is saved at once (one operation, "Undo" in the toast). Checked here with the same rules the
// server applies (core/settings/rules.ts); problems show under the input they concern.
import { Loader2, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { FormAlert } from "@/core/auth/components/form-alert";
import { parseLocaleNumber } from "@/core/fields/input";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Label } from "@/core/ui/label";
import type { ApplyUndoAction, PreviewUndoAction } from "@/core/views/record/undo-dialog";
import { useFocusFirstInvalid } from "@/core/views/use-focus-first-invalid";

import { basisPointsOf, checkTaxRates, percentOf, type TaxRate } from "../rules";
import type { SettingsSaveState } from "../view-types";

import { IssueText, issuesByPath, useIssueText } from "./issues";
import { useUndoToast } from "./use-undo-toast";

interface Row {
  readonly key: string;
  readonly id: string;
  readonly label: Readonly<Record<string, string>>;
  readonly rate: string;
  readonly isDefault: boolean;
}

/** Keys of the rows on screen: by position at first, a counter for rows added later. */
const initialKey = (index: number) => `row-${index}`;

function rowsOf(rates: readonly TaxRate[], locale: string): Row[] {
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, useGrouping: false });
  return rates.map((rate, index) => ({
    key: initialKey(index),
    id: rate.id,
    label: rate.label,
    rate: format.format(percentOf(rate.rate_bp)),
    isDefault: rate.default,
  }));
}

export function TaxRatesEditor({
  rates,
  languages,
  locale,
  save,
  previewUndo,
  applyUndo,
}: {
  rates: readonly TaxRate[];
  /** The enabled languages, each named in its own language. */
  languages: readonly { readonly code: string; readonly name: string }[];
  locale: string;
  save: (rates: TaxRate[]) => Promise<SettingsSaveState>;
  previewUndo: PreviewUndoAction;
  applyUndo: ApplyUndoAction;
}) {
  const t = useTranslations("settings.taxes");
  const tf = useTranslations("views.form");
  const formRef = React.useRef<HTMLFormElement>(null);
  const focusFirstInvalid = useFocusFirstInvalid(formRef);
  const issueText = useIssueText();
  const router = useRouter();
  const [rows, setRows] = React.useState<Row[]>(() => rowsOf(rates, locale));
  // New rates from the server (after a save or an undo) replace the rows; the undo dialog
  // stays mounted, so the toast's "Undo" still opens it.
  const ratesKey = JSON.stringify(rates);
  const [loaded, setLoaded] = React.useState(ratesKey);
  if (loaded !== ratesKey) {
    setLoaded(ratesKey);
    setRows(rowsOf(rates, locale));
  }
  const [state, setState] = React.useState<SettingsSaveState>({ status: "idle" });
  const [pending, startTransition] = React.useTransition();
  const { offer, dialog } = useUndoToast(previewUndo, applyUndo);
  const added = React.useRef(0);

  const update = (key: string, change: Partial<Row>) =>
    setRows((list) => list.map((row) => (row.key === key ? { ...row, ...change } : row)));

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const unreadable: Record<string, string[]> = {};
    const list: TaxRate[] = rows.map((row, index) => {
      const percent = parseLocaleNumber(row.rate, locale);
      const bp = percent === null ? null : basisPointsOf(percent);
      if (bp === null) unreadable[`tax_rates.${index}.rate_bp`] = [t("rateUnreadable")];
      return { id: row.id, label: row.label, rate_bp: bp ?? -1, default: row.isDefault };
    });
    const check = checkTaxRates(list);
    if (!check.ok || Object.keys(unreadable).length > 0) {
      setState({
        status: "error",
        issues: { ...(check.ok ? {} : issuesByPath(check.issues, issueText)), ...unreadable },
      });
      focusFirstInvalid();
      return;
    }
    startTransition(async () => {
      const result = await save(check.value);
      setState(result);
      if (result.status === "error") focusFirstInvalid();
      if (result.status === "saved" && result.operationId) {
        offer(t("saved"), result.operationId);
        router.refresh();
      }
    });
  };

  const issues = state.issues ?? {};
  const listIssues = issues.tax_rates ?? [];

  return (
    <form ref={formRef} noValidate onSubmit={submit} className="flex flex-col gap-4 pb-20 md:pb-0">
      {state.status === "error" && (state.message || listIssues.length > 0) ? (
        <FormAlert variant="danger" focusKey={state}>
          {[state.message, ...listIssues].filter(Boolean).join(" ")}
        </FormAlert>
      ) : null}
      {state.status === "unchanged" ? (
        <p role="status" className="text-sm text-muted-foreground">
          {tf("unchanged")}
        </p>
      ) : null}
      <ul className="flex flex-col gap-3">
        {rows.map((row, index) => {
          const at = (field: string) => `tax_rates.${index}.${field}`;
          const name = t("rateName", { number: index + 1 });
          return (
            <li key={row.key}>
              <fieldset className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4">
                <legend className="px-1 text-sm font-semibold">{name}</legend>
                <div className="grid gap-3 md:grid-cols-[1fr_1fr_8rem]">
                  {languages.map((language) => {
                    const id = `rate-${row.key}-label-${language.code}`;
                    return (
                      <div key={language.code} className="flex min-w-0 flex-col gap-1.5">
                        <Label htmlFor={id}>{t("label", { language: language.name })}</Label>
                        <Input
                          id={id}
                          value={row.label[language.code] ?? ""}
                          maxLength={80}
                          aria-invalid={issues[at("label")] ? true : undefined}
                          onChange={(event) =>
                            update(row.key, {
                              label: { ...row.label, [language.code]: event.target.value },
                            })
                          }
                        />
                      </div>
                    );
                  })}
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor={`rate-${row.key}-percent`}>{t("percent")}</Label>
                    <Input
                      id={`rate-${row.key}-percent`}
                      value={row.rate}
                      inputMode="decimal"
                      aria-invalid={issues[at("rate_bp")] ? true : undefined}
                      aria-describedby={`rate-${row.key}-percent-error`}
                      onChange={(event) => update(row.key, { rate: event.target.value })}
                    />
                    <IssueText
                      id={`rate-${row.key}-percent-error`}
                      messages={issues[at("rate_bp")]}
                    />
                  </div>
                </div>
                <IssueText
                  messages={[...(issues[at("label")] ?? []), ...(issues[at("id")] ?? [])]}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex min-h-10 items-center gap-2 text-sm md:min-h-0">
                    <input
                      type="radio"
                      name="default-rate"
                      className="size-4 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      checked={row.isDefault}
                      onChange={() =>
                        setRows((list) =>
                          list.map((other) => ({ ...other, isDefault: other.key === row.key })),
                        )
                      }
                    />
                    {t("default")}
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={t("remove", { name })}
                    disabled={rows.length === 1}
                    onClick={() => setRows((list) => list.filter((other) => other.key !== row.key))}
                  >
                    <Trash2 aria-hidden="true" />
                    {t("removeShort")}
                  </Button>
                </div>
              </fieldset>
            </li>
          );
        })}
      </ul>
      <Button
        type="button"
        variant="outline"
        className="self-start"
        disabled={rows.length >= 20}
        onClick={() =>
          setRows((list) => [
            ...list,
            {
              key: `added-${++added.current}`,
              id: `r_${crypto.randomUUID().slice(0, 8)}`,
              label: {},
              rate: "",
              isDefault: list.length === 0,
            },
          ])
        }
      >
        <Plus aria-hidden="true" />
        {t("add")}
      </Button>
      <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-border bg-card p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:static md:justify-end md:border-0 md:bg-transparent md:p-0">
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          className="md:order-first"
          onClick={() => {
            setRows(rowsOf(rates, locale));
            setState({ status: "idle" });
          }}
        >
          {tf("cancel")}
        </Button>
        <Button
          type="submit"
          disabled={pending}
          focusableWhenDisabled
          aria-busy={pending}
          className="flex-1 md:flex-none"
        >
          {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {tf("save")}
        </Button>
      </div>
      {dialog}
    </form>
  );
}
