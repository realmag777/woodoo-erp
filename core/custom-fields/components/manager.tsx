"use client";

// The Settings page of custom fields (DIRECTRICES 11, docs/design.md 11.8, 13): model picker
// (models the person may manage), active fields in their order with up/down buttons (keyboard
// accessible, no drag), edit, archive; archived fields with restore and — for the admin — a hard
// delete that shows and asks to type how many records hold a value. Every change is previewed by
// the server and confirmed with its exact count; a success toast offers "Undo" (10 s), which
// opens the undo preview with the overwrite warning.
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Inbox,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import {
  UndoDialog,
  type ApplyUndoAction,
  type PreviewUndoAction,
} from "@/core/views/record/undo-dialog";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { Field, FieldLabel } from "@/core/ui/field";
import { Input } from "@/core/ui/input";
import { SelectField } from "@/core/ui/select";
import { toast } from "@/core/ui/toast";

import type {
  CustomFieldApplyView,
  CustomFieldPreviewView,
  CustomFieldRequest,
  CustomFieldRowView,
  CustomFieldsPageData,
} from "../view-types";

import { FieldDialog } from "./field-dialog";
import { ReviewDetails } from "./review";

type Ready = Extract<CustomFieldPreviewView, { status: "ready" }>;
type Action = CustomFieldRequest["action"];

export interface CustomFieldsManagerProps {
  readonly data: CustomFieldsPageData;
  readonly preview: (request: CustomFieldRequest) => Promise<CustomFieldPreviewView>;
  readonly apply: (input: {
    token: string;
    count: number;
    action: Action;
  }) => Promise<CustomFieldApplyView>;
  readonly previewUndo: PreviewUndoAction;
  readonly applyUndo: ApplyUndoAction;
}

/** A confirm step for archive, restore, move and delete. */
interface Pending {
  readonly action: Exclude<Action, "create" | "update">;
  readonly row: CustomFieldRowView;
  readonly view: CustomFieldPreviewView | null;
}

const TOAST_WITH_ACTION_MS = 10_000;

export function CustomFieldsManager(props: CustomFieldsManagerProps) {
  const { data } = props;
  const t = useTranslations("customFields");
  const tc = useTranslations("common");
  const router = useRouter();
  const [editing, setEditing] = React.useState<{
    row: CustomFieldRowView | null;
    n: number;
  } | null>(null);
  const [pending, setPending] = React.useState<Pending | null>(null);
  const [typed, setTyped] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  const [undoOf, setUndoOf] = React.useState<string | null>(null);
  const counter = React.useRef(0);

  /** Applies a ready preview; null on success, else the message to show. */
  const applyPreview = React.useCallback(
    async (ready: Ready, action: Action): Promise<string | null> => {
      let result: CustomFieldApplyView;
      try {
        result = await props.apply({ token: ready.token, count: ready.count, action });
      } catch {
        return t("review.failed");
      }
      if (result.status !== "applied") return result.message;
      const operationId = result.operationId;
      const toastId: string = toast.add({
        title: result.message,
        type: "success",
        timeout: TOAST_WITH_ACTION_MS,
        actionProps: {
          children: t("undo"),
          onClick: () => {
            toast.close(toastId);
            setUndoOf(operationId);
          },
        },
      });
      setEditing(null);
      setPending(null);
      router.refresh();
      return null;
    },
    [props, router, t],
  );

  async function ask(action: Pending["action"], row: CustomFieldRowView, extra?: "up" | "down") {
    setFailure(null);
    setTyped("");
    setPending({ action, row, view: null });
    const request: CustomFieldRequest =
      action === "move" ? { action, id: row.id, direction: extra ?? "up" } : { action, id: row.id };
    let view: CustomFieldPreviewView;
    try {
      view = await props.preview(request);
    } catch {
      view = { status: "error", message: t("review.failed") };
    }
    setPending((current) =>
      current && current.row.id === row.id ? { ...current, view } : current,
    );
  }

  async function confirmPending() {
    if (!pending?.view || pending.view.status !== "ready") return;
    setBusy(true);
    try {
      const message = await applyPreview(pending.view, pending.action);
      if (message) setFailure(message);
    } finally {
      setBusy(false);
    }
  }

  const openEditor = (row: CustomFieldRowView | null) => {
    counter.current += 1;
    setEditing({ row, n: counter.current });
  };

  const deleting = pending?.action === "delete";
  const ready = pending?.view?.status === "ready" ? pending.view : null;
  // Deleting values needs the count typed (design.md 13.2); more than 50 records too (3.7).
  const mustType = ready ? (deleting && ready.valueCount > 0) || ready.count > 50 : false;
  const typedTarget = ready ? (deleting ? ready.valueCount : ready.count) : 0;
  const canConfirm = ready !== null && (!mustType || typed.trim() === String(typedTarget));

  const rowActions = (row: CustomFieldRowView, index: number) => {
    if (row.archived) {
      return (
        <>
          <Button
            variant="outline"
            size="sm"
            aria-label={t("actions.restore", { field: row.label })}
            title={t("actions.restore", { field: row.label })}
            onClick={() => ask("restore", row)}
          >
            <ArchiveRestore aria-hidden="true" />
            <span aria-hidden="true">{t("buttons.restore")}</span>
          </Button>
          {data.canDelete ? (
            <Button
              variant="outline"
              size="sm"
              className="text-danger"
              aria-label={t("actions.delete", { field: row.label })}
              title={t("actions.delete", { field: row.label })}
              onClick={() => ask("delete", row)}
            >
              <Trash2 aria-hidden="true" />
              <span aria-hidden="true">{t("buttons.delete")}</span>
            </Button>
          ) : null}
        </>
      );
    }
    const last = index === data.active.length - 1;
    return (
      <>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("actions.moveUp", { field: row.label })}
          title={t("actions.moveUp", { field: row.label })}
          disabled={index === 0}
          onClick={() => ask("move", row, "up")}
        >
          <ArrowUp aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("actions.moveDown", { field: row.label })}
          title={t("actions.moveDown", { field: row.label })}
          disabled={last}
          onClick={() => ask("move", row, "down")}
        >
          <ArrowDown aria-hidden="true" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          aria-label={t("actions.edit", { field: row.label })}
          title={t("actions.edit", { field: row.label })}
          onClick={() => openEditor(row)}
        >
          <Pencil aria-hidden="true" />
          <span aria-hidden="true" className="hidden md:inline">
            {t("buttons.edit")}
          </span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          aria-label={t("actions.archive", { field: row.label })}
          title={t("actions.archive", { field: row.label })}
          onClick={() => ask("archive", row)}
        >
          <Archive aria-hidden="true" />
          <span aria-hidden="true" className="hidden md:inline">
            {t("buttons.archive")}
          </span>
        </Button>
      </>
    );
  };

  const list = (rows: readonly CustomFieldRowView[], labelledBy: string) => (
    <ul
      aria-labelledby={labelledBy}
      className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card"
    >
      {rows.map((row, index) => (
        <li
          key={row.id}
          className="flex flex-col gap-2 px-3 py-3 md:flex-row md:items-center md:gap-4"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="font-medium break-words">{row.label}</span>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <code className="font-mono">{row.key}</code>
              <span aria-hidden="true">·</span>
              <span>{row.typeLabel}</span>
              {row.draft.required ? <Badge>{t("flags.required")}</Badge> : null}
              {row.draft.showInList ? <Badge>{t("flags.showInList")}</Badge> : null}
              {row.draft.searchable ? <Badge>{t("flags.searchable")}</Badge> : null}
              {row.missingLanguages.length > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 font-medium text-warning">
                  <TriangleAlert aria-hidden="true" className="size-3" />
                  {t("missingTranslation", { languages: row.missingLanguages.join(", ") })}
                </span>
              ) : null}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1 md:justify-end">
            {rowActions(row, index)}
          </div>
        </li>
      ))}
    </ul>
  );

  const pendingTitle = pending
    ? pending.action === "delete"
      ? t("review.deleteTitle", { field: pending.row.label })
      : t("review.title")
    : "";

  return (
    <section
      aria-labelledby="custom-fields-title"
      className="flex max-w-[720px] min-w-0 flex-col gap-6"
    >
      <header className="flex flex-col gap-2">
        <h1
          id="custom-fields-title"
          className="text-xl font-semibold tracking-[-0.01em] md:text-2xl"
        >
          {t("title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </header>

      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <div className="min-w-0 md:w-72">
          <SelectField
            label={t("model")}
            options={data.models.map((model) => ({ value: model.subject, label: model.label }))}
            value={data.subject}
            onValueChange={(value) => {
              if (value && value !== data.subject) {
                router.push(`?model=${encodeURIComponent(value)}`);
              }
            }}
          />
        </div>
        <Button className="md:ms-auto" onClick={() => openEditor(null)}>
          <Plus aria-hidden="true" />
          {t("add")}
        </Button>
      </div>

      <section aria-labelledby="active-fields" className="flex flex-col gap-3">
        <h2 id="active-fields" className="text-lg font-semibold">
          {t("activeTitle")}
        </h2>
        {data.active.length > 0 ? (
          list(data.active, "active-fields")
        ) : (
          <div
            role="status"
            className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-10 text-center"
          >
            <Inbox aria-hidden="true" className="size-10 text-muted-foreground" />
            <p className="text-lg font-semibold">{t("emptyTitle")}</p>
            <p className="text-sm text-muted-foreground">
              {t("emptyText", { model: data.modelLabel })}
            </p>
          </div>
        )}
      </section>

      <section aria-labelledby="archived-fields" className="flex flex-col gap-3">
        <div>
          <h2 id="archived-fields" className="text-lg font-semibold">
            {t("archivedTitle")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("archivedDescription")}</p>
        </div>
        {data.archived.length > 0 ? (
          list(data.archived, "archived-fields")
        ) : (
          <p className="text-sm text-muted-foreground">{t("emptyArchived")}</p>
        )}
      </section>

      {editing ? (
        <FieldDialog
          key={editing.n}
          open
          row={editing.row}
          subject={data.subject}
          languages={data.languages}
          defaultLanguage={data.defaultLanguage}
          onClose={() => setEditing(null)}
          preview={props.preview}
          apply={applyPreview}
        />
      ) : null}

      <Dialog
        open={pending !== null}
        onOpenChange={(open) => (open ? undefined : setPending(null))}
      >
        <DialogContent closeLabel={tc("close")} aria-busy={pending?.view === null}>
          <DialogTitle>{pendingTitle}</DialogTitle>
          {!pending?.view ? (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              {t("review.loading")}
            </p>
          ) : pending.view.status === "ready" ? (
            <>
              <DialogDescription>
                {deleting
                  ? t("review.deleteText", { count: pending.view.valueCount })
                  : t("review.description", { count: pending.view.count })}
              </DialogDescription>
              <ReviewDetails preview={pending.view} />
              {mustType ? (
                <Field name="confirm-count">
                  <FieldLabel>{t("review.typeCount", { count: typedTarget })}</FieldLabel>
                  <Input
                    inputMode="numeric"
                    autoComplete="off"
                    value={typed}
                    onChange={(event) => setTyped(event.target.value)}
                  />
                </Field>
              ) : null}
            </>
          ) : (
            <Alert variant={pending.view.status === "error" ? "danger" : "info"}>
              {pending.view.message}
            </Alert>
          )}
          {failure ? <Alert variant="danger">{failure}</Alert> : null}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button variant="outline" onClick={() => setPending(null)}>
              {t("review.cancel")}
            </Button>
            {ready ? (
              <Button
                variant={deleting ? "destructive" : "default"}
                onClick={confirmPending}
                disabled={busy || !canConfirm}
                focusableWhenDisabled
                aria-busy={busy}
              >
                {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {deleting
                  ? t("review.deleteConfirm", { count: ready.valueCount })
                  : t("review.apply", { count: ready.count })}
              </Button>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      <UndoDialog
        operationId={undoOf}
        onClose={() => setUndoOf(null)}
        previewUndo={props.previewUndo}
        applyUndo={props.applyUndo}
      />
    </section>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 font-medium">
      {children}
    </span>
  );
}
