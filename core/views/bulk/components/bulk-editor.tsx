"use client";

// The bulk editor (docs/design.md 3, 11.7; DIRECTRICES 13): the data grid of a model's records for
// the current filter, a selection (by hand, or every record matching the filter — resolved on the
// server), bulk operations on it, pending cell edits with their bar, and the server's preview →
// exact-count confirmation → apply in batches → result report → Undo. Nothing here writes: every
// change goes through the core change-set engine on the server. Below 768 px the grid gives way to
// a list of records with the same toolbar (bulk operations on a selection).
import { ChevronDown, History, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import type { BulkOperation } from "@/core/changes/bulk-ops";
import type { ClientField } from "@/core/fields/client";
import type { InputContext } from "@/core/fields/input";
import { createFormatters } from "@/core/i18n/format";
import { defaultLocale, isLocale } from "@/core/i18n/config";
import { cn } from "@/core/lib/utils";
import { Alert } from "@/core/ui/alert";
import { Button, buttonVariants } from "@/core/ui/button";
import { DataGrid } from "@/core/ui/data-grid/data-grid";
import { useLeaveLock } from "@/core/ui/leave-guard";
import { LockableLink } from "@/core/ui/lockable-link";
import {
  displayValue,
  emptyPending,
  pendingEdits,
  pendingReducer,
  summarize,
  type GridColumn,
} from "@/core/ui/data-grid/model";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/core/ui/menu";
import { toast } from "@/core/ui/toast";

import type { BulkActions } from "../../module-page";
import { UndoDialog, type ApplyUndoAction, type PreviewUndoAction } from "../../record/undo-dialog";
import { announceWritten } from "../../record/written";
import {
  GRID_PAGE_SIZE,
  type BulkApplyView,
  type BulkPreviewRequest,
  type BulkPreviewView,
  type GridPage,
  type GridRow,
} from "../types";

import {
  OperationDialog,
  operationChoices,
  fieldsFor,
  type OperationChoice,
} from "./operation-dialog";
import { PreviewDialog } from "./preview-dialog";

type T = (key: string, values?: Record<string, string | number>) => string;

const TOAST_WITH_ACTION_MS = 10_000;

export interface BulkEditorProps {
  readonly subject: string;
  /** The page's title (the grid's accessible name). */
  readonly title: string;
  readonly columns: readonly GridColumn[];
  /** Every field the person sees (copy sources of an operation). */
  readonly fields: readonly ClientField[];
  readonly initial: GridPage;
  /** The list's search params of the current filter. */
  readonly query: string;
  readonly input: InputContext;
  readonly historyHref: string;
  readonly actions: {
    readonly bulk: BulkActions;
    readonly previewUndo: PreviewUndoAction;
    readonly applyUndo: ApplyUndoAction;
  };
  /** A selection handed over by the model's list (all matching, or ids). */
  readonly initialSelection?: { readonly all: boolean; readonly ids: readonly string[] };
  /** The column chooser (custom fields), rendered by the page. */
  readonly columnChooser?: React.ReactNode;
}

interface Selection {
  /** Every record matching the filter (the server decides which). */
  readonly all: boolean;
  readonly ids: ReadonlySet<string>;
  readonly anchor: number | null;
}

const noSelection: Selection = { all: false, ids: new Set(), anchor: null };

export function BulkEditor(props: BulkEditorProps) {
  const { subject, columns } = props;
  const t = useTranslations("views.bulk") as unknown as T;
  const tv = useTranslations("views") as unknown as T;
  const tg = useTranslations("views.grid") as unknown as T;
  const router = useRouter();
  const locale = isLocale(props.input.locale) ? props.input.locale : defaultLocale;
  const formatters = React.useMemo(
    () => createFormatters(locale, props.input.timeZone),
    [locale, props.input.timeZone],
  );

  // Loaded pages by offset (a new map on every page that arrives).
  const [pages, setPages] = React.useState<ReadonlyMap<number, readonly GridRow[]>>(
    () => new Map([[props.initial.offset, props.initial.rows]]),
  );
  const loading = React.useRef(new Set<number>());
  const [total, setTotal] = React.useState(props.initial.total);
  const [titles, setTitles] = React.useState<Record<string, string>>(props.initial.titles);
  const [failedLoad, setFailedLoad] = React.useState(false);

  const rowAt = React.useCallback(
    (index: number): GridRow | undefined => {
      const offset = Math.floor(index / GRID_PAGE_SIZE) * GRID_PAGE_SIZE;
      return pages.get(offset)?.[index - offset];
    },
    [pages],
  );

  const fetchPage = React.useCallback(
    async (offset: number) => {
      if (loading.current.has(offset)) return;
      loading.current.add(offset);
      try {
        const page = await props.actions.bulk.rows({ subject, query: props.query, offset });
        if (!page) {
          setFailedLoad(true);
          return;
        }
        setPages((current) => new Map(current).set(page.offset, page.rows));
        setTotal(page.total);
        setTitles((current) => ({ ...current, ...page.titles }));
      } catch {
        setFailedLoad(true);
      } finally {
        loading.current.delete(offset);
      }
    },
    [props.actions.bulk, props.query, subject],
  );

  const loadAround = React.useCallback(
    (index: number) => {
      const offset = Math.floor(index / GRID_PAGE_SIZE) * GRID_PAGE_SIZE;
      if (!pages.has(offset)) void fetchPage(offset);
    },
    [fetchPage, pages],
  );

  /** Loads again every page loaded so far (after an apply or an undo: new values, versions). */
  const reload = React.useCallback(async () => {
    const offsets = [...pages.keys()];
    setPages(new Map());
    await Promise.all(offsets.map((offset) => fetchPage(offset)));
  }, [fetchPage, pages]);

  const [pending, dispatch] = React.useReducer(pendingReducer, emptyPending);
  const summary = summarize(pending);
  const [selection, setSelection] = React.useState<Selection>(() =>
    props.initialSelection
      ? { all: props.initialSelection.all, ids: new Set(props.initialSelection.ids), anchor: null }
      : noSelection,
  );
  const [density, setDensity] = React.useState<"compact" | "comfortable">("compact");
  const [choice, setChoice] = React.useState<OperationChoice | null>(null);
  const [preview, setPreview] = React.useState<BulkPreviewView | "loading" | null>(null);
  const [request, setRequest] = React.useState<BulkPreviewRequest | null>(null);
  const [applying, setApplying] = React.useState(false);
  const [report, setReport] = React.useState<BulkApplyView | null>(null);
  // The discard dialog: from the bar's "Discard", or on the way out (`leave`: Back, signing out).
  const [discarding, setDiscarding] = React.useState<{
    readonly leave?: { readonly proceed: () => void };
  } | null>(null);
  const [undoOf, setUndoOf] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const toolbarRef = React.useRef<HTMLDivElement>(null);

  // Pending edits are not saved (design.md 3.5): while there are any, the app's navigation and
  // the address-changing controls are disabled (core/ui/leave-guard.ts), Back and signing out ask
  // with the discard dialog, and a reload gets the browser's prompt. The way out is Apply or
  // Discard in the pending bar. Nothing may be discarded while an apply runs.
  const leaveFocus = React.useRef<HTMLElement | "grid" | null>(null);
  useLeaveLock(summary.changes > 0, (proceed) => {
    // Staying returns the focus where it was (the user menu's item is gone: the grid's active
    // cell then, design.md 13.6) — never to the top of the page.
    const from = document.activeElement;
    leaveFocus.current = from instanceof HTMLElement && from !== document.body ? from : "grid";
    setDiscarding({ leave: { proceed } });
  });
  function focusAfterDiscard(): HTMLElement | boolean {
    const target = leaveFocus.current;
    leaveFocus.current = null;
    if (target === null) return true;
    if (target !== "grid" && target.isConnected) return target;
    return (
      document.querySelector<HTMLElement>('[role="grid"] [role="gridcell"][tabindex="0"]') ??
      toolbarRef.current ??
      true
    );
  }

  function closeDiscard(confirmed: boolean) {
    const leave = discarding?.leave;
    setDiscarding(null);
    if (!confirmed) return;
    dispatch({ type: "clear" });
    leave?.proceed();
  }

  const versionOf = (id: string): string | undefined => {
    for (const rows of pages.values()) {
      const row = rows.find((candidate) => candidate.id === id);
      if (row) return row.version;
    }
    return undefined;
  };

  const selectedCount = selection.all ? total : selection.ids.size;
  const selectionText = selection.all
    ? t("toolbar.allSelected", { total })
    : t("toolbar.selected", { selected: selection.ids.size, total });

  function toggleRow(id: string, index: number, range: boolean) {
    setSelection((current) => {
      const ids = new Set(current.all ? [] : current.ids);
      const on = !ids.has(id);
      if (range && current.anchor !== null) {
        const [from, to] = [Math.min(current.anchor, index), Math.max(current.anchor, index)];
        for (let at = from; at <= to; at++) {
          const row = rowAt(at);
          if (row) ids.add(row.id);
        }
      } else if (on) ids.add(id);
      else ids.delete(id);
      return { all: false, ids, anchor: index };
    });
  }

  async function runPreview(next: BulkPreviewRequest) {
    setRequest(next);
    setPreview("loading");
    try {
      setPreview(await props.actions.bulk.preview(next));
    } catch {
      setPreview({
        status: "error",
        message: t("errors.load"),
        count: 0,
        changes: 0,
        records: [],
        excluded: [],
        changedSinceLoaded: 0,
      });
    }
  }

  function review() {
    if (summary.changes === 0) return;
    if (summary.invalid > 0) {
      setNotice(t("errors.invalidPending"));
      return;
    }
    setNotice(null);
    void runPreview({ subject, mode: "edits", edits: pendingEdits(pending, versionOf) });
  }

  function openOperation(next: OperationChoice) {
    if (summary.changes > 0) {
      setNotice(t("errors.pendingFirst"));
      return;
    }
    if (selectedCount === 0) {
      setNotice(t("errors.noSelection"));
      return;
    }
    setNotice(null);
    setChoice(next);
  }

  function previewOperation(operation: BulkOperation) {
    setChoice(null);
    const ids = [...selection.ids];
    const versions = Object.fromEntries(
      ids.flatMap((id) => {
        const version = versionOf(id);
        return version ? [[id, version]] : [];
      }),
    );
    void runPreview({
      subject,
      mode: "operation",
      selection: selection.all ? { kind: "filter", query: props.query } : { kind: "ids", ids },
      versions,
      operation,
    });
  }

  async function apply(token: string, count: number) {
    setApplying(true);
    try {
      const result = await props.actions.bulk.apply({ subject, token, count });
      if (result.status === "error") {
        setPreview((current) =>
          current && current !== "loading"
            ? {
                ...current,
                status: "error",
                message: result.message,
                ...(result.refresh ? { refresh: true } : {}),
              }
            : current,
        );
        // The records changed meanwhile: the grid shows their current values too.
        if (result.refresh) void reload();
        return;
      }
      setPreview(null);
      announceWritten(result.records ?? []);
      if (request?.mode === "edits" && result.status === "applied") dispatch({ type: "clear" });
      if (result.status === "applied" && result.operationId) {
        const operationId = result.operationId;
        const toastId: string = toast.add({
          title: result.message,
          type: "success",
          timeout: TOAST_WITH_ACTION_MS,
          actionProps: {
            children: tv("form.undo"),
            onClick: () => {
              toast.close(toastId);
              setUndoOf(operationId);
            },
          },
        });
      } else {
        setReport(result);
      }
      await reload();
      router.refresh();
    } finally {
      setApplying(false);
    }
  }

  const editable = columns.filter((column) => column.editable).map((column) => column.field);
  const display = { formatters, yes: tv("yes"), no: tv("no"), titles };
  const shown = [...pages.values()].flat();

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div
        ref={toolbarRef}
        tabIndex={-1}
        className="flex flex-wrap items-center gap-2 rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span
          className="text-sm text-muted-foreground tabular-nums"
          data-testid="selection-summary"
        >
          {selectionText}
        </span>
        {total > 0 && !selection.all ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSelection({ all: true, ids: new Set(), anchor: null })}
          >
            {t("toolbar.selectAll", { total })}
          </Button>
        ) : null}
        {selectedCount > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => setSelection(noSelection)}>
            {t("toolbar.clear")}
          </Button>
        ) : null}
        <div className="ms-auto flex flex-wrap items-center gap-2">
          <Menu>
            <MenuTrigger render={<Button variant="default" />}>
              {t("toolbar.action")}
              <ChevronDown aria-hidden="true" />
            </MenuTrigger>
            <MenuContent align="end">
              {operationChoices
                .filter((option) => fieldsFor(option, editable, props.fields).length > 0)
                .map((option) => (
                  <MenuItem key={option} onClick={() => openOperation(option)}>
                    {t(`ops.${option}`)}
                  </MenuItem>
                ))}
            </MenuContent>
          </Menu>
          {props.columnChooser}
          <label className="hidden items-center gap-2 text-sm md:flex">
            <input
              type="checkbox"
              checked={density === "compact"}
              onChange={(event) => setDensity(event.target.checked ? "compact" : "comfortable")}
              className="size-4 accent-primary"
            />
            {t("toolbar.compact")}
          </label>
          <LockableLink href={props.historyHref} className={buttonVariants({ variant: "outline" })}>
            <History aria-hidden="true" />
            {t("toolbar.history")}
          </LockableLink>
        </div>
      </div>
      {notice ? <Alert variant="warning">{notice}</Alert> : null}
      {failedLoad ? <Alert variant="danger">{t("errors.load")}</Alert> : null}

      <div className="hidden md:block">
        <DataGrid
          label={props.title}
          columns={columns}
          total={total}
          rowAt={rowAt}
          loadAround={loadAround}
          pending={pending}
          dispatch={dispatch}
          isSelected={(id) => selection.all || selection.ids.has(id)}
          toggleRow={toggleRow}
          display={display}
          input={props.input}
          density={density}
          onReview={review}
          onLeave={() => toolbarRef.current?.focus()}
        />
      </div>

      {/* Below 768 px: the records as a list, with the same selection and bulk operations. */}
      <div className="flex flex-col gap-2 md:hidden">
        <p className="text-xs text-muted-foreground">{t("mobile.hint")}</p>
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          {shown.map((row, index) => (
            <li key={row.id} data-row={row.title} className="flex items-start gap-3 px-3 py-3">
              <input
                type="checkbox"
                checked={selection.all || selection.ids.has(row.id)}
                onChange={() => toggleRow(row.id, index, false)}
                aria-label={tg("selectRow", { title: row.title })}
                className="mt-1 size-5 accent-primary"
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate font-medium">{row.title}</span>
                <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {columns
                    .filter((column) => column.editable)
                    .map((column) => (
                      <span key={column.key} className="tabular-nums">
                        <span className="sr-only">{column.field.label}: </span>
                        {displayValue(column.field, row.values[column.key], display) || "—"}
                      </span>
                    ))}
                </span>
              </div>
            </li>
          ))}
        </ul>
        {shown.length < total ? (
          <Button variant="outline" onClick={() => loadAround(shown.length)}>
            {t("mobile.loadMore")}
          </Button>
        ) : null}
      </div>

      {summary.changes > 0 ? (
        <div
          role="region"
          aria-label={t("pending.review")}
          className="sticky bottom-0 z-30 flex flex-wrap items-center gap-2 border-t border-border bg-card p-2 shadow-md"
        >
          <div className="flex min-w-0 flex-col">
            <span className="text-sm font-medium" data-testid="pending-summary">
              {t("pending.bar", { changes: summary.changes, records: summary.records })}
            </span>
            <span
              className={cn(
                "text-xs",
                summary.invalid > 0 ? "text-danger" : "text-muted-foreground",
              )}
            >
              {summary.invalid > 0
                ? t("pending.invalid", { count: summary.invalid })
                : t("pending.unsaved")}
            </span>
          </div>
          <div className="ms-auto flex gap-2">
            <Button variant="ghost" onClick={() => setDiscarding({})}>
              {t("pending.discard")}
            </Button>
            <Button onClick={review} disabled={summary.invalid > 0} focusableWhenDisabled>
              {t("pending.review")}
              <kbd className="hidden text-xs opacity-80 md:inline">{t("pending.shortcut")}</kbd>
            </Button>
          </div>
        </div>
      ) : null}

      <OperationDialog
        choice={choice}
        editable={editable}
        all={props.fields}
        selection={selectionText}
        input={props.input}
        onPreview={previewOperation}
        onClose={() => setChoice(null)}
      />
      <PreviewDialog
        preview={preview}
        applying={applying}
        onApply={(token, count) => void apply(token, count)}
        onRefresh={() => (request ? void runPreview(request) : undefined)}
        onClose={() => setPreview(null)}
        formatTime={(iso) => formatters.dateTime(iso)}
      />

      <Dialog
        open={discarding !== null}
        onOpenChange={(open) => (open ? undefined : closeDiscard(false))}
      >
        <DialogContent
          closeLabel={t("dialog.cancel")}
          className="md:max-w-[480px]"
          finalFocus={focusAfterDiscard}
        >
          <DialogTitle>
            {discarding?.leave ? t("leave.title") : t("pending.discardTitle")}
          </DialogTitle>
          <DialogDescription>
            {discarding?.leave
              ? applying
                ? t("leave.busy")
                : t("leave.text")
              : t("pending.discardText", { changes: summary.changes })}
          </DialogDescription>
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button variant="outline" autoFocus onClick={() => closeDiscard(false)}>
              {discarding?.leave ? t("leave.stay") : t("dialog.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={applying}
              focusableWhenDisabled
              onClick={() => closeDiscard(true)}
            >
              {discarding?.leave ? t("leave.confirm") : t("pending.discardConfirm")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={report !== null} onOpenChange={(open) => (open ? undefined : setReport(null))}>
        <DialogContent closeLabel={t("report.close")} className="md:max-w-[560px]">
          <DialogTitle>{t("report.title")}</DialogTitle>
          {report ? (
            <>
              <Alert variant={report.status === "failed" ? "danger" : "warning"}>
                {report.message}
              </Alert>
              {report.failed.length > 0 ? (
                <div className="text-sm">
                  <p className="font-medium">{t("report.failed")}</p>
                  <ul className="max-h-40 list-disc overflow-y-auto ps-5 text-xs">
                    {report.failed.map((item, index) => (
                      <li key={`${item.id ?? "x"}-${index}`}>
                        {item.title}: {item.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {report.notAttempted > 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("report.notAttempted", { count: report.notAttempted })}
                </p>
              ) : null}
              <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
                <Button variant="outline" onClick={() => setReport(null)}>
                  {t("report.close")}
                </Button>
                {report.applied > 0 && report.operationId ? (
                  <Button
                    onClick={() => {
                      setUndoOf(report.operationId as string);
                      setReport(null);
                    }}
                  >
                    {t("report.undo")}
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <UndoDialog
        operationId={undoOf}
        onClose={() => setUndoOf(null)}
        previewUndo={props.actions.previewUndo}
        applyUndo={props.actions.applyUndo}
        onApplied={() => void reload()}
      />
      {preview === "loading" || applying ? (
        <p role="status" className="sr-only">
          <Loader2 aria-hidden="true" />
          {applying ? t("preview.applying") : t("preview.loading")}
        </p>
      ) : null}
    </div>
  );
}
