"use client";

// The history of bulk operations (docs/design.md 11.7, 13.3): date, who (with the actor type),
// what changed, how many records, the status, and "Undo" where the person may undo it — which
// opens the undo preview with its warning that later changes are overwritten.
import { useTranslations } from "next-intl";
import * as React from "react";

import { Button } from "@/core/ui/button";
import { StatusBadge } from "@/core/ui/status-badge";

import { UndoDialog, type ApplyUndoAction, type PreviewUndoAction } from "../../record/undo-dialog";
import type { BulkHistoryRow } from "../types";

type T = (key: string, values?: Record<string, string | number>) => string;

const tones = {
  applied: "confirmed",
  partial: "partially-delivered",
  failed: "cancelled",
  undone: "draft",
  applying: "sent",
} as const;

export function HistoryList({
  rows,
  previewUndo,
  applyUndo,
}: {
  readonly rows: readonly BulkHistoryRow[];
  readonly previewUndo: PreviewUndoAction;
  readonly applyUndo: ApplyUndoAction;
}) {
  const t = useTranslations("views.bulk.history") as unknown as T;
  const [undoOf, setUndoOf] = React.useState<string | null>(null);
  const undo = (row: BulkHistoryRow) =>
    row.undoable ? (
      <Button variant="outline" size="sm" onClick={() => setUndoOf(row.id)}>
        {t("undo")}
      </Button>
    ) : null;
  return (
    <>
      <div className="hidden overflow-x-auto rounded-lg border border-border bg-card md:block">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">{t("title")}</caption>
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("when")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("who")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("summary")}
              </th>
              <th scope="col" className="px-3 py-2 text-end font-medium">
                {t("records")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("status")}
              </th>
              <th scope="col" className="px-3 py-2">
                <span className="sr-only">{t("undo")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                data-operation={row.id}
                className="h-12 border-b border-border last:border-b-0"
              >
                <td className="px-3 py-2 whitespace-nowrap tabular-nums">{row.when}</td>
                <td className="px-3 py-2">
                  <span className="block">{row.who}</span>
                  <span className="text-xs text-muted-foreground">{row.actorType}</span>
                </td>
                <td className="px-3 py-2">{row.summary}</td>
                <td className="px-3 py-2 text-end tabular-nums">{row.records}</td>
                <td className="px-3 py-2">
                  <StatusBadge tone={tones[row.statusKey]}>{row.status}</StatusBadge>
                </td>
                <td className="px-3 py-2 text-end">{undo(row)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card md:hidden">
        {rows.map((row) => (
          <li
            key={row.id}
            data-operation={row.id}
            className="flex flex-col gap-1 px-3 py-3 text-sm"
          >
            <span className="font-medium">{row.summary}</span>
            <span className="text-xs text-muted-foreground">
              {row.when} · {row.who} ({row.actorType}) · {row.records}
            </span>
            <span className="flex items-center justify-between gap-2">
              <StatusBadge tone={tones[row.statusKey]}>{row.status}</StatusBadge>
              {undo(row)}
            </span>
          </li>
        ))}
      </ul>
      <UndoDialog
        operationId={undoOf}
        onClose={() => setUndoOf(null)}
        previewUndo={previewUndo}
        applyUndo={applyUndo}
      />
    </>
  );
}
