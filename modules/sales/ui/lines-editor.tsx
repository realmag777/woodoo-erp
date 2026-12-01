"use client";

// The lines editor of an order (docs/design.md 11.4): a compact table from 768 px, a card per line
// below, the totals per tax rate under it. "Add line" and each line's "Edit" open the line dialog;
// "Remove" asks first. Every change is one command (one operation) answered with a toast offering
// "Undo", then the page is read again: the lines and totals shown are always the server's.
// Descriptions are text (React escapes them): markup typed into a line is shown as typed.
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { useUndoToast } from "@/core/settings/components/use-undo-toast";
import type { RecordSlotProps } from "@/core/views/module-page";

import { LineDialog } from "./line-dialog";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;

export interface EditorLine {
  readonly id: string;
  readonly version: string;
  readonly productId: string | null;
  readonly description: string;
  /** Formatted for reading, and as the person types it (no grouping). */
  readonly quantity: string;
  readonly quantityInput: string;
  readonly unitPrice: string;
  readonly unitPriceInput: string;
  readonly discount: string;
  readonly discountInput: string;
  readonly rateId: string;
  readonly rate: string;
  readonly net: string;
  /** Once confirmed: delivered and invoiced quantities, formatted. */
  readonly delivered?: string;
  readonly invoiced?: string;
}

export interface EditorRate {
  readonly id: string;
  readonly label: string;
  readonly isDefault: boolean;
}

export interface EditorTotals {
  readonly byRate: readonly {
    readonly key: string;
    readonly label: string;
    readonly base: string;
    readonly tax: string;
  }[];
  readonly untaxed: string;
  readonly tax: string;
  readonly total: string;
}

export interface LinesEditorProps {
  readonly orderId: string;
  readonly lines: readonly EditorLine[];
  /** Which progress columns the lines carry (a confirmed order), or null. */
  readonly progress?: { readonly delivered: boolean; readonly invoiced: boolean } | null;
  readonly rates: readonly EditorRate[];
  readonly totals: EditorTotals;
  /** The order no longer takes line changes (confirmed, cancelled). */
  readonly locked: boolean;
  readonly canEdit: boolean;
  readonly canRemove: boolean;
  readonly actions: RecordSlotProps["actions"];
}

const cell = "px-3 py-2 align-top";

export function LinesEditor(props: LinesEditorProps) {
  const t = useTranslations("sales.lines" as never) as unknown as ModuleT;
  const tc = useTranslations("common");
  const router = useRouter();
  const { offer, dialog } = useUndoToast(props.actions.previewUndo, props.actions.applyUndo);
  const [editing, setEditing] = React.useState<EditorLine | "new" | null>(null);
  const [removing, setRemoving] = React.useState<EditorLine | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [removeError, setRemoveError] = React.useState<string | null>(null);
  const command = props.actions.command;

  async function remove() {
    if (!command || !removing) return;
    setBusy(true);
    setRemoveError(null);
    try {
      const result = await command({
        module: "sales",
        command: "removeLine",
        input: { lineId: removing.id },
      });
      if (result.status === "error") {
        setRemoveError(result.message);
        return;
      }
      setRemoving(null);
      if (result.operationId)
        offer(result.message ?? t("removed"), result.operationId, result.undoable);
      router.refresh();
    } catch {
      setRemoveError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  const rowActions = (line: EditorLine, index: number) => (
    <div className="flex justify-end gap-1">
      {props.canEdit ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("editLine", { n: index + 1 })}
          onClick={() => setEditing(line)}
        >
          <Pencil aria-hidden="true" />
        </Button>
      ) : null}
      {props.canRemove ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("removeLine", { n: index + 1 })}
          onClick={() => {
            setRemoveError(null);
            setRemoving(line);
          }}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
  const withActions = props.canEdit || props.canRemove;

  return (
    <section aria-labelledby="sales-lines-title" className="flex max-w-[960px] flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="sales-lines-title" className="text-lg font-semibold">
          {t("title")}
        </h2>
        {props.canEdit ? (
          <Button type="button" onClick={() => setEditing("new")}>
            <Plus aria-hidden="true" />
            {t("add")}
          </Button>
        ) : null}
      </div>
      {props.locked ? <Alert variant="info">{t("locked")}</Alert> : null}

      {props.lines.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center">
          <p className="font-medium">{t("empty")}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {props.canEdit ? t("emptyHelp") : t("emptyReadonly")}
          </p>
        </div>
      ) : (
        <>
          {/* From 768 px: a compact table. */}
          <div className="hidden overflow-x-auto rounded-lg border border-border md:block">
            <table className="w-full text-sm" aria-labelledby="sales-lines-title">
              <thead className="bg-muted text-start text-xs font-medium text-muted-foreground">
                <tr>
                  <th scope="col" className={`${cell} text-start`}>
                    {t("description")}
                  </th>
                  <th scope="col" className={`${cell} text-end`}>
                    {t("quantity")}
                  </th>
                  {props.progress?.delivered ? (
                    <th scope="col" className={`${cell} text-end`}>
                      {t("delivered")}
                    </th>
                  ) : null}
                  {props.progress?.invoiced ? (
                    <th scope="col" className={`${cell} text-end`}>
                      {t("invoiced")}
                    </th>
                  ) : null}
                  <th scope="col" className={`${cell} text-end`}>
                    {t("unitPrice")}
                  </th>
                  <th scope="col" className={`${cell} text-end`}>
                    {t("discount")}
                  </th>
                  <th scope="col" className={`${cell} text-start`}>
                    {t("taxRate")}
                  </th>
                  <th scope="col" className={`${cell} text-end`}>
                    {t("net")}
                  </th>
                  {withActions ? (
                    <th scope="col" className={cell}>
                      <span className="sr-only">{t("actions")}</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {props.lines.map((line, index) => (
                  <tr key={line.id} className="border-t border-border" data-line={line.id}>
                    <td className={`${cell} break-words whitespace-pre-wrap`}>
                      {line.description}
                    </td>
                    <td className={`${cell} text-end tabular-nums`}>{line.quantity}</td>
                    {props.progress?.delivered ? (
                      <td className={`${cell} text-end tabular-nums`} data-cell="delivered">
                        {line.delivered ?? ""}
                      </td>
                    ) : null}
                    {props.progress?.invoiced ? (
                      <td className={`${cell} text-end tabular-nums`} data-cell="invoiced">
                        {line.invoiced ?? ""}
                      </td>
                    ) : null}
                    <td className={`${cell} text-end tabular-nums`}>{line.unitPrice}</td>
                    <td className={`${cell} text-end tabular-nums`}>{line.discount}</td>
                    <td className={cell}>{line.rate}</td>
                    <td className={`${cell} text-end font-medium tabular-nums`}>{line.net}</td>
                    {withActions ? <td className="px-1 py-1">{rowActions(line, index)}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Below 768 px: a card per line. */}
          <ul className="flex flex-col gap-2 md:hidden" aria-labelledby="sales-lines-title">
            {props.lines.map((line, index) => (
              <li
                key={line.id}
                className="flex flex-col gap-1 rounded-lg border border-border bg-card p-3"
                data-line={line.id}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 font-medium break-words whitespace-pre-wrap">
                    {line.description}
                  </p>
                  {withActions ? rowActions(line, index) : null}
                </div>
                <p className="text-sm text-muted-foreground tabular-nums">
                  {t("cardFigures", { quantity: line.quantity, price: line.unitPrice })}
                  {line.discount ? ` · ${t("cardDiscount", { discount: line.discount })}` : ""}
                </p>
                {line.delivered !== undefined ? (
                  <p className="text-sm text-muted-foreground tabular-nums">
                    {t("cardDelivered", { quantity: line.delivered })}
                    {line.invoiced !== undefined
                      ? ` · ${t("cardInvoiced", { quantity: line.invoiced })}`
                      : ""}
                  </p>
                ) : null}
                <p className="flex justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">{line.rate}</span>
                  <span className="font-medium tabular-nums">{line.net}</span>
                </p>
              </li>
            ))}
          </ul>
        </>
      )}

      <dl
        aria-label={t("totals")}
        className="ms-auto grid w-full max-w-sm grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm"
      >
        {props.totals.byRate.map((rate) => (
          <React.Fragment key={rate.key}>
            <dt className="text-muted-foreground">{t("rateBase", { rate: rate.label })}</dt>
            <dd className="text-end tabular-nums" data-total={`base-${rate.key}`}>
              {rate.base}
            </dd>
            <dt className="text-muted-foreground">{t("rateTax", { rate: rate.label })}</dt>
            <dd className="text-end tabular-nums" data-total={`tax-${rate.key}`}>
              {rate.tax}
            </dd>
          </React.Fragment>
        ))}
        <dt className="border-t border-border pt-2">{t("untaxed")}</dt>
        <dd className="border-t border-border pt-2 text-end tabular-nums" data-total="untaxed">
          {props.totals.untaxed}
        </dd>
        <dt>{t("tax")}</dt>
        <dd className="text-end tabular-nums" data-total="tax">
          {props.totals.tax}
        </dd>
        <dt className="text-base font-semibold">{t("total")}</dt>
        <dd className="text-end text-base font-semibold tabular-nums" data-total="total">
          {props.totals.total}
        </dd>
      </dl>

      {editing && command ? (
        <LineDialog
          orderId={props.orderId}
          line={editing === "new" ? null : editing}
          rates={props.rates}
          command={command}
          onClose={() => setEditing(null)}
          onSaved={(message, operationId) => {
            setEditing(null);
            if (operationId) offer(message, operationId);
            router.refresh();
          }}
        />
      ) : null}

      <Dialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[480px]">
          <DialogTitle>{t("removeTitle")}</DialogTitle>
          <DialogDescription>
            {t("removeText", { description: removing?.description.slice(0, 120) ?? "" })}
          </DialogDescription>
          {removeError ? <Alert variant="danger">{removeError}</Alert> : null}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" autoFocus onClick={() => setRemoving(null)}>
              {t("keep")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={remove}
            >
              {t("remove")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {dialog}
    </section>
  );
}
