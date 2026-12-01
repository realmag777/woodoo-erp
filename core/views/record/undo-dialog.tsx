"use client";

// Undo with warning (DIRECTRICES 3.6, docs/design.md 13.3): the server previews the undo of an
// operation — records, fields, current value → restored value — with a mandatory warning that
// undo overwrites later changes (and which records changed since). Confirming applies it with the
// preview's token and exact count. Refusals are explained and leave no confirm button.
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { cn } from "@/core/lib/utils";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/core/ui/dialog";
import { toast } from "@/core/ui/toast";

import { overwritesNothing, type ApplyUndoState, type UndoPreviewView } from "../save-state";

import { announceWritten } from "./written";

export type PreviewUndoAction = (operationId: string) => Promise<UndoPreviewView>;
export type ApplyUndoAction = (input: { token: string; count: number }) => Promise<ApplyUndoState>;

type UndoT = (key: string, values?: Record<string, number>) => string;

/** What the undo does: restores records, adds opposite ones, or both (counted apart). */
function describeUndo(
  items: readonly { readonly added?: boolean; readonly removed?: boolean }[],
  count: number,
  t: UndoT,
): string {
  // Records the operation created are deleted, not restored (L02).
  if (items.length > 0 && items.every((item) => item.removed)) {
    return t("descriptionRemoved", { count });
  }
  const added = items.filter((item) => item.added).length;
  const restored = items.length - added;
  if (items.length > 0 && restored === 0) return t("descriptionAdded", { count });
  if (added > 0) return t("descriptionMixed", { restored, added });
  return t("description", { count });
}

export function UndoDialog({
  operationId,
  onClose,
  previewUndo,
  applyUndo,
  onApplied,
  returnFocus,
}: {
  /** The operation to undo; the dialog is open while set. */
  operationId: string | null;
  onClose: () => void;
  previewUndo: PreviewUndoAction;
  applyUndo: ApplyUndoAction;
  /** After an applied undo, with what it wrote (records and their new versions). */
  onApplied?: (result: ApplyUndoState) => void;
  /**
   * Where the focus goes when the dialog closes, for a dialog opened from a menu item (whose
   * trigger Base UI no longer knows): the element, or null to let the dialog decide.
   */
  returnFocus?: () => HTMLElement | null;
}) {
  const t = useTranslations("views.undo");
  const tc = useTranslations("common");
  const router = useRouter();
  const [preview, setPreview] = React.useState<{ id: string; view: UndoPreviewView } | null>(null);
  const [applying, setApplying] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!operationId) return;
    let live = true;
    previewUndo(operationId).then(
      (view) => {
        if (live) setPreview({ id: operationId, view });
      },
      () => {
        if (live)
          setPreview({ id: operationId, view: { status: "refused", message: t("failed") } });
      },
    );
    return () => {
      live = false;
    };
  }, [operationId, previewUndo, t]);

  const view = preview && preview.id === operationId ? preview.view : null;
  const close = () => {
    setPreview(null);
    setError(null);
    onClose();
  };

  async function confirm() {
    if (!view?.token || !view.count) return;
    setApplying(true);
    setError(null);
    try {
      const result = await applyUndo({ token: view.token, count: view.count });
      if (result.status === "applied") {
        toast.add({ title: result.message, type: "success" });
        close();
        // What the page shows follows at once (versions), the refresh brings the rest.
        announceWritten(result.records ?? []);
        onApplied?.(result);
        router.refresh();
      } else {
        setError(result.message);
      }
    } catch {
      setError(t("failed"));
    } finally {
      setApplying(false);
    }
  }

  return (
    <Dialog open={operationId !== null} onOpenChange={(open) => (open ? undefined : close())}>
      <DialogContent
        closeLabel={tc("close")}
        aria-busy={view === null}
        {...(returnFocus ? { finalFocus: () => returnFocus() ?? true } : {})}
      >
        <DialogTitle>{t("title")}</DialogTitle>
        {view === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            {t("loading")}
          </p>
        ) : view.status !== "ready" ? (
          <Alert variant={view.status === "refused" ? "danger" : "info"}>{view.message}</Alert>
        ) : (
          <>
            <DialogDescription>
              {/* Added records (the opposite of a stock move) are not "restored": said apart. */}
              {describeUndo(view.items ?? [], view.count ?? 0, t as unknown as UndoT)}
            </DialogDescription>
            {overwritesNothing(view) ? null : (
              <Alert variant="warning">
                <p className="font-medium">{t("overwriteWarning")}</p>
                {view.overwrites && view.overwrites.length > 0 ? (
                  <>
                    <p className="pt-1">{t("changedSince", { count: view.overwrites.length })}</p>
                    <ul className="list-disc ps-5 pt-1 wrap-anywhere">
                      {view.overwrites.map((item, index) => (
                        <li key={index}>
                          {item.title}: {item.fields.join(", ")}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </Alert>
            )}
            {view.notes && view.notes.length > 0 ? (
              <Alert variant="info">
                <ul className="flex flex-col gap-1">
                  {view.notes.map((note, index) => (
                    <li key={index}>{note}</li>
                  ))}
                </ul>
              </Alert>
            ) : null}
            <div className="flex flex-col gap-3">
              {(view.items ?? []).map((item, index) => (
                <section key={index} className="rounded-md border border-border">
                  <h3
                    className={cn(
                      "px-3 py-2 text-sm font-medium wrap-anywhere",
                      item.changes.length > 0 && "border-b border-border",
                    )}
                  >
                    {item.title}
                  </h3>
                  {/* Fixed columns: a long value wraps inside its own column (only an unbroken
                      token breaks mid-word), never squeezing the field's label. A record the
                      undo removes has no table: its name says it all. */}
                  {item.changes.length === 0 ? null : (
                    <table className="w-full table-fixed text-sm">
                      <colgroup>
                        <col className="w-[34%]" />
                        <col />
                        <col />
                      </colgroup>
                      <thead className="sr-only">
                        <tr>
                          <th scope="col">{t("field")}</th>
                          <th scope="col">{t("current")}</th>
                          <th scope="col">{t("restored")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {item.changes.map((change, row) => (
                          <tr key={row} className="border-b border-border last:border-b-0">
                            <th
                              scope="row"
                              className="px-2 py-2 text-start align-top font-normal text-muted-foreground wrap-break-word md:px-3"
                            >
                              {change.field}
                            </th>
                            {item.added ? (
                              <td
                                colSpan={2}
                                className="px-2 py-2 align-top font-medium wrap-break-word md:px-3"
                              >
                                <span className="sr-only">{t("addedValue")}: </span>
                                {change.restored}
                              </td>
                            ) : (
                              <>
                                <td className="px-2 py-2 align-top text-muted-foreground wrap-break-word md:px-3">
                                  <span className="sr-only">{t("current")}: </span>
                                  {change.current}
                                </td>
                                <td className="px-2 py-2 align-top font-medium wrap-break-word md:px-3">
                                  <span aria-hidden="true" className="pe-2 text-muted-foreground">
                                    →
                                  </span>
                                  <span className="sr-only">{t("restored")}: </span>
                                  {change.restored}
                                </td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              ))}
            </div>
          </>
        )}
        {error ? <Alert variant="danger">{error}</Alert> : null}
        <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <DialogClose render={<Button variant="outline" />}>{t("cancel")}</DialogClose>
          {view?.status === "ready" ? (
            <Button
              onClick={confirm}
              disabled={applying}
              focusableWhenDisabled
              aria-busy={applying}
            >
              {applying ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("apply", { count: view.count ?? 0 })}
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
