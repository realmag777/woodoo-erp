"use client";

// The detail of one audit entry (docs/design.md 11.3, 13.3): a sheet from the right with who, when,
// the operation and its state, the record (a link when its page may be opened), and before → after
// per field. "Undo operation" opens the same undo dialog as the form's toast: preview with the
// overwrite warning, then confirm. The entry is in the URL (?entry=), so it can be linked; one
// the person may not read shows a not-found state and no data.
import { ExternalLink, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { DrawerTitle, SheetDrawer, SheetDrawerContent } from "@/core/ui/drawer";
import {
  UndoDialog,
  type ApplyUndoAction,
  type PreviewUndoAction,
} from "@/core/views/record/undo-dialog";

import type { AuditEntryView } from "../view";

import { ActorTypeLabel } from "./actor-type";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm wrap-anywhere">{children}</dd>
    </div>
  );
}

export function AuditEntryDrawer({
  entry,
  closeHref,
  previewUndo,
  applyUndo,
}: {
  /** The entry, or null when it does not exist or the person may not read it. */
  entry: AuditEntryView | null;
  closeHref: string;
  previewUndo: PreviewUndoAction;
  applyUndo: ApplyUndoAction;
}) {
  const t = useTranslations("audit");
  const tc = useTranslations("common");
  const router = useRouter();
  const [open, setOpen] = React.useState(true);
  const [undoOf, setUndoOf] = React.useState<string | null>(null);

  return (
    <SheetDrawer
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        setOpen(false);
        router.push(closeHref, { scroll: false });
      }}
    >
      <SheetDrawerContent closeLabel={tc("close")} aria-describedby={undefined}>
        <DrawerTitle>{t("drawer.title")}</DrawerTitle>
        {entry === null ? (
          <Alert variant="info">
            <p className="font-medium">{t("drawer.notFoundTitle")}</p>
            <p>{t("drawer.notFoundText")}</p>
          </Alert>
        ) : (
          <>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Fact label={t("columns.time")}>
                <time dateTime={entry.timeIso}>{entry.time}</time>
              </Fact>
              <Fact label={t("columns.actorType")}>
                <ActorTypeLabel type={entry.actorType} label={entry.actorTypeLabel} />
              </Fact>
              <Fact label={t("columns.actor")}>{entry.actor}</Fact>
              <Fact label={t("columns.action")}>{entry.actionLabel}</Fact>
              <Fact label={t("columns.operation")}>
                {entry.summary}
                {entry.operationStatus ? (
                  <span className="block text-xs text-muted-foreground">
                    {t("drawer.status", { status: entry.operationStatus })}
                  </span>
                ) : null}
              </Fact>
              <Fact label={t("columns.subject")}>{entry.subjectLabel}</Fact>
              <Fact label={t("columns.record")}>
                {entry.recordHref ? (
                  <Link
                    href={entry.recordHref}
                    className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {entry.record}
                    <ExternalLink aria-hidden="true" className="size-3.5" />
                    <span className="sr-only">{t("drawer.openRecord")}</span>
                  </Link>
                ) : (
                  entry.record
                )}
              </Fact>
            </dl>

            <section aria-labelledby="audit-changes-title" className="flex flex-col gap-2">
              <h3 id="audit-changes-title" className="text-sm font-semibold">
                {t("drawer.changes")}
              </h3>
              {entry.changes.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("drawer.noChanges")}</p>
              ) : (
                <div className="overflow-x-auto rounded-md border border-border">
                  {/* Fixed columns, as in the undo dialog: long values wrap in their own column. */}
                  <table className="w-full table-fixed text-sm">
                    <colgroup>
                      <col className="w-[34%]" />
                      <col />
                      <col />
                    </colgroup>
                    <thead className="border-b border-border bg-muted/50">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-start text-xs font-medium">
                          {t("drawer.field")}
                        </th>
                        <th scope="col" className="px-3 py-2 text-start text-xs font-medium">
                          {t("drawer.before")}
                        </th>
                        <th scope="col" className="px-3 py-2 text-start text-xs font-medium">
                          {t("drawer.after")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {entry.changes.map((change) => (
                        <tr
                          key={change.name}
                          className="border-b border-border align-top last:border-b-0"
                        >
                          <th
                            scope="row"
                            className="px-2 py-2 text-start font-normal wrap-break-word md:px-3"
                          >
                            <span className={change.unknown ? "font-mono text-xs" : undefined}>
                              {change.label}
                            </span>
                            {change.unknown ? (
                              <span className="block text-xs text-muted-foreground">
                                {t("drawer.removedField")}
                              </span>
                            ) : null}
                          </th>
                          <td className="px-2 py-2 text-muted-foreground wrap-break-word md:px-3">
                            {change.before || t("drawer.empty")}
                          </td>
                          <td className="px-2 py-2 font-medium wrap-break-word md:px-3">
                            <span aria-hidden="true" className="pe-1 text-muted-foreground">
                              →
                            </span>
                            {change.after || t("drawer.empty")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {entry.undoOperationId ? (
              <div className="flex flex-col gap-2 border-t border-border pt-4">
                <p className="text-xs text-muted-foreground">{t("drawer.undoHint")}</p>
                <Button
                  variant="outline"
                  className="self-start"
                  onClick={() => setUndoOf(entry.undoOperationId)}
                >
                  <Undo2 aria-hidden="true" />
                  {t("drawer.undo")}
                </Button>
              </div>
            ) : null}
            <UndoDialog
              operationId={undoOf}
              onClose={() => setUndoOf(null)}
              previewUndo={previewUndo}
              applyUndo={applyUndo}
            />
          </>
        )}
      </SheetDrawerContent>
    </SheetDrawer>
  );
}
