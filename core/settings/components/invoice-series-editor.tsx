"use client";

// Invoice series (DIRECTRICES 9.2, docs/design.md 11.8, 13.5): one card per series — code,
// prefix with the year tokens, digits, rectifying, active — with an example of its first number
// this year. The whole list is saved at once (one operation, "Undo" in the toast). Numbering
// itself belongs to invoicing (stage 6): a series that already numbered invoices cannot be
// removed here, only deactivated. Checked with the server's own rules (core/settings/rules.ts).
import { Loader2, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { FormAlert } from "@/core/auth/components/form-alert";
import { Button } from "@/core/ui/button";
import { Checkbox } from "@/core/ui/checkbox";
import { Input } from "@/core/ui/input";
import { Label } from "@/core/ui/label";
import { Switch } from "@/core/ui/switch";
import type { ApplyUndoAction, PreviewUndoAction } from "@/core/views/record/undo-dialog";
import { useFocusFirstInvalid } from "@/core/views/use-focus-first-invalid";

import {
  checkInvoiceSeries,
  formatInvoiceNumber,
  seriesCountersOf,
  type InvoiceSeries,
  type SeriesCounters,
} from "../rules";
import type { SettingsSaveState } from "../view-types";

import { IssueText, issuesByPath, useIssueText } from "./issues";
import { useUndoToast } from "./use-undo-toast";

interface Row {
  readonly key: string;
  readonly code: string;
  readonly prefix: string;
  readonly padding: string;
  readonly rectifying: boolean;
  readonly active: boolean;
  /** It has numbered invoices: it stays (deactivate it instead). */
  readonly numbered: boolean;
}

/** Keys of the rows on screen: by position at first, a counter for rows added later. */
const initialKey = (index: number) => `row-${index}`;

function rowsOf(series: readonly InvoiceSeries[]): Row[] {
  return series.map((item, index) => ({
    key: initialKey(index),
    code: item.code,
    prefix: item.prefix,
    padding: String(item.padding),
    rectifying: item.rectifying,
    active: item.active,
    numbered: Object.keys(item.next_number).length > 0,
  }));
}

export function InvoiceSeriesEditor({
  series,
  year,
  save,
  previewUndo,
  applyUndo,
}: {
  series: readonly InvoiceSeries[];
  /** The current year, for the example numbers. */
  year: number;
  /** `loaded`: the counters on screen; a stale page gets `reload` back instead of a failure. */
  save: (series: InvoiceSeries[], loaded: SeriesCounters) => Promise<SettingsSaveState>;
  previewUndo: PreviewUndoAction;
  applyUndo: ApplyUndoAction;
}) {
  const t = useTranslations("settings.invoiceSeries");
  const tf = useTranslations("views.form");
  const issueText = useIssueText();
  const router = useRouter();
  const formRef = React.useRef<HTMLFormElement>(null);
  const focusFirstInvalid = useFocusFirstInvalid(formRef);
  const [rows, setRows] = React.useState<Row[]>(() => rowsOf(series));
  // New series from the server (after a save or an undo) replace the rows; the undo dialog
  // stays mounted, so the toast's "Undo" still opens it. After a reload (invoicing numbered a
  // series while the page was open) the person's edits stay, with the numbered flags renewed.
  const seriesKey = JSON.stringify(series);
  const [loaded, setLoaded] = React.useState(seriesKey);
  const [reloading, setReloading] = React.useState(false);
  if (loaded !== seriesKey) {
    setLoaded(seriesKey);
    if (reloading) {
      setReloading(false);
      const numbered = new Set(
        series.filter((item) => Object.keys(item.next_number).length > 0).map((item) => item.code),
      );
      setRows((list) => {
        const kept = list.map((row) => ({ ...row, numbered: numbered.has(row.code) }));
        // A series numbered meanwhile stays: back on the list if it was removed here.
        const missing = rowsOf(series)
          .filter((row) => row.numbered && !kept.some((other) => other.code === row.code))
          .map((row) => ({ ...row, key: `reloaded-${row.code}` }));
        return [...kept, ...missing];
      });
    } else {
      setRows(rowsOf(series));
    }
  }
  const [state, setState] = React.useState<SettingsSaveState>({ status: "idle" });
  const [pending, startTransition] = React.useTransition();
  const { offer, dialog } = useUndoToast(previewUndo, applyUndo);
  const added = React.useRef(0);

  const update = (key: string, change: Partial<Row>) =>
    setRows((list) => list.map((row) => (row.key === key ? { ...row, ...change } : row)));

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const list = rows.map((row) => ({
      code: row.code,
      prefix: row.prefix,
      padding: /^\d+$/.test(row.padding.trim()) ? Number(row.padding) : Number.NaN,
      rectifying: row.rectifying,
      active: row.active,
      // Counters are the server's: it keeps each series' own (core/settings/service.ts).
      next_number: {},
    }));
    const check = checkInvoiceSeries(list);
    if (!check.ok) {
      setState({ status: "error", issues: issuesByPath(check.issues, issueText) });
      focusFirstInvalid();
      return;
    }
    startTransition(async () => {
      const result = await save(check.value, seriesCountersOf(series));
      setState(result);
      if (result.reload) {
        setReloading(true);
        router.refresh();
      }
      if (result.status === "error") focusFirstInvalid();
      if (result.status === "saved" && result.operationId) {
        offer(t("saved"), result.operationId);
        router.refresh();
      }
    });
  };

  const issues = state.issues ?? {};
  const listIssues = issues.invoice_series ?? [];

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
          const at = (field: string) => `invoice_series.${index}.${field}`;
          const id = (field: string) => `series-${row.key}-${field}`;
          const name = t("seriesName", { code: row.code || String(index + 1) });
          const padding = Number(row.padding);
          const example =
            Number.isInteger(padding) && padding >= 1 && padding <= 8
              ? formatInvoiceNumber({ prefix: row.prefix.trim(), padding }, year, 1)
              : "—";
          return (
            <li key={row.key}>
              <fieldset className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4">
                <legend className="px-1 text-sm font-semibold">{name}</legend>
                <div className="grid gap-3 md:grid-cols-[6rem_1fr_6rem]">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor={id("code")}>{t("code")}</Label>
                    <Input
                      id={id("code")}
                      value={row.code}
                      maxLength={4}
                      autoCapitalize="characters"
                      readOnly={row.numbered}
                      aria-invalid={issues[at("code")] ? true : undefined}
                      aria-describedby={id("code-error")}
                      onChange={(event) =>
                        update(row.key, { code: event.target.value.toUpperCase() })
                      }
                    />
                    <IssueText id={id("code-error")} messages={issues[at("code")]} />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor={id("prefix")}>{t("prefix")}</Label>
                    <Input
                      id={id("prefix")}
                      value={row.prefix}
                      maxLength={24}
                      autoCapitalize="characters"
                      aria-invalid={issues[at("prefix")] ? true : undefined}
                      aria-describedby={`${id("prefix-help")} ${id("prefix-error")}`}
                      onChange={(event) => update(row.key, { prefix: event.target.value })}
                    />
                    <p id={id("prefix-help")} className="text-xs text-muted-foreground">
                      {t("prefixHelp")}
                    </p>
                    <IssueText id={id("prefix-error")} messages={issues[at("prefix")]} />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor={id("padding")}>{t("padding")}</Label>
                    <Input
                      id={id("padding")}
                      value={row.padding}
                      inputMode="numeric"
                      maxLength={1}
                      aria-invalid={issues[at("padding")] ? true : undefined}
                      aria-describedby={id("padding-error")}
                      onChange={(event) => update(row.key, { padding: event.target.value })}
                    />
                    <IssueText id={id("padding-error")} messages={issues[at("padding")]} />
                  </div>
                </div>
                <p className="text-sm text-muted-foreground">
                  {t("example")} <span className="font-mono text-foreground">{example}</span>
                </p>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                  <label className="flex min-h-10 items-center gap-2 text-sm font-medium md:min-h-0">
                    <Checkbox
                      checked={row.rectifying}
                      onCheckedChange={(checked) => update(row.key, { rectifying: checked })}
                    />
                    {t("rectifying")}
                  </label>
                  <label className="flex min-h-10 items-center gap-2 text-sm font-medium md:min-h-0">
                    <Switch
                      checked={row.active}
                      onCheckedChange={(checked) => update(row.key, { active: checked })}
                    />
                    {t("active")}
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="ms-auto"
                    aria-label={t("remove", { name })}
                    disabled={row.numbered || rows.length === 1}
                    onClick={() => setRows((list) => list.filter((other) => other.key !== row.key))}
                  >
                    <Trash2 aria-hidden="true" />
                    {t("removeShort")}
                  </Button>
                </div>
                {row.numbered ? (
                  <p className="text-xs text-muted-foreground">{t("numbered")}</p>
                ) : null}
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
              code: "",
              prefix: "",
              padding: "4",
              rectifying: false,
              active: true,
              numbered: false,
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
            setRows(rowsOf(series));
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
