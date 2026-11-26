"use client";

// The pipeline board (docs/design.md 11.5, 13.3, 13.4, 13.6): one column per stage — its name in
// the stage's colour, the number of deals and the sum of their expected values in the active
// locale — and one card per deal. A card moves by drag (mouse, touch after a short press, or the
// keyboard: Space lifts its handle, ←/→ change column, Space drops, Escape cancels; every step is
// announced) or with its "Move to…" menu. Each move is one save of the deal through the record
// service (one operation): the card moves at once, the toast "Moved to …" offers Undo (the undo
// preview), and a refusal puts the card back with the reason. Moving into a lost stage first asks
// for the lost reason. The board scrolls sideways inside itself, so the page never does.
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  pointerWithin,
  rectIntersection,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { AlertCircle, GripVertical, Loader2, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { createFormatters } from "@/core/i18n/format";
import { isLocale, defaultLocale } from "@/core/i18n/config";
import type { InputContext } from "@/core/fields/input";
import { cn } from "@/core/lib/utils";
import { initialsOf } from "@/core/shell/initials";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { inputClassName } from "@/core/ui/input";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuTrigger,
} from "@/core/ui/menu";
import { StatusBadge } from "@/core/ui/status-badge";
import { toast } from "@/core/ui/toast";
import type { SaveAction } from "@/core/views/record/form-view";
import {
  UndoDialog,
  type ApplyUndoAction,
  type PreviewUndoAction,
} from "@/core/views/record/undo-dialog";
import { initialSaveState } from "@/core/views/save-state";

import {
  columnOf,
  columnTotals,
  isOverdue,
  moveCard,
  type PipelineCard,
  type PipelineColumn,
} from "../pipeline";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;

const TOAST_WITH_ACTION_MS = 10_000;

export interface PipelineBoardProps {
  readonly columns: readonly PipelineColumn[];
  /** Changes when the server's board changes: the board then shows the server's again. */
  readonly signature: string;
  readonly canMove: boolean;
  /** The company's day (YYYY-MM-DD), for overdue close dates. */
  readonly today: string;
  readonly context: InputContext;
  readonly save: SaveAction;
  readonly previewUndo: PreviewUndoAction;
  readonly applyUndo: ApplyUndoAction;
}

/** A move waiting for its lost reason. */
interface Asking {
  readonly cardId: string;
  readonly toColumn: string;
}

// Pointer within a column first; the keyboard (no pointer) by the dragged card's overlap.
const collision: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  return within.length > 0 ? within : rectIntersection(args);
};

/** ←/→ move a lifted card to the previous or next column (columns are the droppables). */
const columnKeys: KeyboardCoordinateGetter = (event, { context, currentCoordinates }) => {
  if (event.code !== "ArrowRight" && event.code !== "ArrowLeft") return undefined;
  const rects = [...context.droppableRects.entries()]
    .map(([id, rect]) => ({ id: String(id), rect }))
    .sort((a, b) => a.rect.left - b.rect.left);
  const current = context.over
    ? rects.findIndex((entry) => entry.id === String(context.over?.id))
    : rects.findIndex(
        (entry) =>
          currentCoordinates.x >= entry.rect.left && currentCoordinates.x < entry.rect.right,
      );
  const next = rects[current + (event.code === "ArrowRight" ? 1 : -1)];
  if (!next) return currentCoordinates;
  event.preventDefault();
  return { x: next.rect.left + 12, y: next.rect.top + 56 };
};

export function PipelineBoard(props: PipelineBoardProps) {
  // A module's catalog: next-intl's types know the core's only (keys checked by tests/i18n).
  const t = useTranslations("crm.pipeline" as never) as unknown as ModuleT;
  const tf = useTranslations("views.form");
  const tc = useTranslations("common");
  const router = useRouter();
  const locale = isLocale(props.context.locale) ? props.context.locale : defaultLocale;
  const formatters = React.useMemo(
    () => createFormatters(locale, props.context.timeZone),
    [locale, props.context.timeZone],
  );

  const [columns, setColumns] = React.useState(props.columns);
  // A new board from the server (after a save, an undo, a refresh) replaces the local one.
  const [seen, setSeen] = React.useState(props.signature);
  if (seen !== props.signature) {
    setSeen(props.signature);
    setColumns(props.columns);
  }
  const [asking, setAsking] = React.useState<Asking | null>(null);
  const [reason, setReason] = React.useState("");
  const [reasonError, setReasonError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [undoOf, setUndoOf] = React.useState<string | null>(null);
  // After a move the card is in another column: its menu button gets the focus back (13.6).
  const focusCard = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    const id = focusCard.current;
    if (!id) return;
    focusCard.current = null;
    document.querySelector<HTMLElement>(`[data-card-menu="${CSS.escape(id)}"]`)?.focus();
  }, [columns]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: columnKeys }),
  );

  const columnName = (id: string | number | undefined) =>
    columns.find((column) => column.id === String(id))?.name ?? "";
  const cardTitle = (id: string | number) =>
    columns.flatMap((column) => column.cards).find((card) => card.id === String(id))?.title ?? "";
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("announce.start", { title: cardTitle(active.id) }),
    onDragOver: ({ active, over }) =>
      over
        ? t("announce.over", { title: cardTitle(active.id), stage: columnName(over.id) })
        : t("announce.away", { title: cardTitle(active.id) }),
    onDragEnd: ({ active, over }) =>
      over
        ? t("announce.end", { title: cardTitle(active.id), stage: columnName(over.id) })
        : t("announce.cancel", { title: cardTitle(active.id) }),
    onDragCancel: ({ active }) => t("announce.cancel", { title: cardTitle(active.id) }),
  };

  /** Saves the move; the card is already in its new column, and goes back on a refusal. */
  async function commit(cardId: string, toColumn: string, lostReason: string | null) {
    const before = columns;
    const target = columns.find((column) => column.id === toColumn);
    setColumns(moveCard(columns, cardId, toColumn));
    focusCard.current = cardId;
    const form = new FormData();
    form.set("__subject", "crm.deal");
    form.set("__id", cardId);
    form.set("__fields", lostReason === null ? "stage" : "stage,lost_reason");
    form.set("stage", toColumn);
    if (lostReason !== null) form.set("lost_reason", lostReason);
    setSaving(true);
    try {
      const state = await props.save(initialSaveState, form);
      if (state.status === "saved" || state.status === "unchanged") {
        setAsking(null);
        if (state.operationId) {
          const operationId = state.operationId;
          const toastId: string = toast.add({
            title: t("moved", { stage: target?.name ?? "" }),
            type: "success",
            timeout: TOAST_WITH_ACTION_MS,
            actionProps: {
              children: tf("undo"),
              onClick: () => {
                toast.close(toastId);
                setUndoOf(operationId);
              },
            },
          });
        }
        router.refresh();
        return;
      }
      setColumns(before);
      focusCard.current = cardId;
      const fieldError = state.fieldErrors?.lost_reason?.[0];
      if (lostReason !== null && fieldError) {
        setReasonError(fieldError);
        return;
      }
      setAsking(null);
      const message =
        Object.values(state.fieldErrors ?? {})
          .flat()
          .join(" ") ||
        state.formError ||
        t("failed");
      toast.add({ title: message, type: "error", priority: "high" });
    } catch {
      setColumns(before);
      toast.add({ title: t("failed"), type: "error", priority: "high" });
    } finally {
      setSaving(false);
    }
  }

  function move(cardId: string, toColumn: string) {
    const from = columnOf(columns, cardId);
    const target = columns.find((column) => column.id === toColumn);
    if (!from || !target || from.id === toColumn) return;
    if (target.kind === "lost") {
      setReason("");
      setReasonError(null);
      setAsking({ cardId, toColumn });
      return;
    }
    void commit(cardId, toColumn, null);
  }

  function onDragEnd(event: DragEndEvent) {
    if (event.over) move(String(event.active.id), String(event.over.id));
  }

  const asked = asking ? columns.find((column) => column.id === asking.toColumn) : undefined;
  const askedCard = asking
    ? columns.flatMap((column) => column.cards).find((card) => card.id === asking.cardId)
    : undefined;

  return (
    <>
      <DndContext
        // A fixed id: the accessibility ids it renders match between server and browser.
        id="pipeline-board"
        sensors={sensors}
        collisionDetection={collision}
        onDragEnd={onDragEnd}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: t("instructions") },
        }}
      >
        <div
          role="region"
          aria-label={t("board")}
          tabIndex={-1}
          className="relative -mx-4 flex min-w-0 snap-x gap-3 overflow-x-auto px-4 pb-4 md:mx-0 md:px-0"
        >
          {columns.map((column) => (
            <Column
              key={column.id}
              column={column}
              columns={columns}
              canMove={props.canMove}
              today={props.today}
              totals={formatters.money(columnTotals(column.cards).value)}
              formatDate={(date) => formatters.date(`${date}T12:00:00Z`)}
              formatMoney={formatters.money}
              onMove={move}
            />
          ))}
        </div>
      </DndContext>

      <Dialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[480px]">
          <DialogTitle>{t("lost.title", { stage: asked?.name ?? "" })}</DialogTitle>
          <DialogDescription>{t("lost.text", { title: askedCard?.title ?? "" })}</DialogDescription>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!asking) return;
              if (reason.trim() === "") {
                setReasonError(t("lost.required"));
                return;
              }
              void commit(asking.cardId, asking.toColumn, reason.trim());
            }}
          >
            <label htmlFor="lost-reason" className="text-sm font-medium">
              {t("lost.label")}
              <span aria-hidden="true" className="ms-0.5 text-danger">
                *
              </span>
            </label>
            <textarea
              id="lost-reason"
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                setReasonError(null);
              }}
              maxLength={500}
              rows={3}
              autoFocus
              aria-required
              aria-invalid={reasonError ? true : undefined}
              aria-describedby={reasonError ? "lost-reason-error" : undefined}
              className={cn(inputClassName, "h-auto min-h-20 py-2")}
            />
            {reasonError ? (
              <p id="lost-reason-error" className="flex items-start gap-1 text-xs text-danger">
                <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                <span>{reasonError}</span>
              </p>
            ) : null}
            <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
              <Button type="button" variant="outline" onClick={() => setAsking(null)}>
                {t("lost.cancel")}
              </Button>
              <Button
                type="submit"
                disabled={saving}
                focusableWhenDisabled
                aria-busy={saving || undefined}
              >
                {saving ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {t("lost.confirm", { stage: asked?.name ?? "" })}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <UndoDialog
        operationId={undoOf}
        onClose={() => setUndoOf(null)}
        previewUndo={props.previewUndo}
        applyUndo={props.applyUndo}
      />
      {saving && !asking ? (
        <p role="status" className="sr-only">
          {t("saving")}
        </p>
      ) : null}
    </>
  );
}

function Column({
  column,
  columns,
  canMove,
  today,
  totals,
  formatDate,
  formatMoney,
  onMove,
}: {
  column: PipelineColumn;
  columns: readonly PipelineColumn[];
  canMove: boolean;
  today: string;
  totals: string;
  formatDate: (date: string) => string;
  formatMoney: (cents: number) => string;
  onMove: (cardId: string, toColumn: string) => void;
}) {
  // A module's catalog: next-intl's types know the core's only (keys checked by tests/i18n).
  const t = useTranslations("crm.pipeline" as never) as unknown as ModuleT;
  const { setNodeRef, isOver } = useDroppable({ id: column.id, disabled: !canMove });
  const headingId = `stage-${column.id}`;
  return (
    <section
      ref={setNodeRef}
      aria-labelledby={headingId}
      data-stage={column.name}
      className={cn(
        "flex w-72 shrink-0 snap-start flex-col gap-2 rounded-lg border border-border bg-muted/40 p-2",
        isOver && "border-primary bg-accent/60",
      )}
    >
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 pt-1">
        <h2 id={headingId} className="min-w-0">
          <StatusBadge tone={column.tone}>{column.name}</StatusBadge>
        </h2>
        <span
          className="text-xs text-muted-foreground tabular-nums"
          aria-label={t("count", { count: column.cards.length })}
        >
          {column.cards.length}
        </span>
        <span
          className="ms-auto text-xs font-medium tabular-nums"
          aria-label={t("total", { total: totals })}
          data-total
        >
          {totals}
        </span>
      </header>
      {column.cards.length === 0 ? (
        <p className="px-1 py-6 text-center text-xs text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {column.cards.map((card) => (
            <Card
              key={card.id}
              card={card}
              column={column}
              columns={columns}
              canMove={canMove}
              overdue={column.kind === "open" && isOverdue(card.close, today)}
              formatDate={formatDate}
              formatMoney={formatMoney}
              onMove={onMove}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Card({
  card,
  column,
  columns,
  canMove,
  overdue,
  formatDate,
  formatMoney,
  onMove,
}: {
  card: PipelineCard;
  column: PipelineColumn;
  columns: readonly PipelineColumn[];
  canMove: boolean;
  overdue: boolean;
  formatDate: (date: string) => string;
  formatMoney: (cents: number) => string;
  onMove: (cardId: string, toColumn: string) => void;
}) {
  // A module's catalog: next-intl's types know the core's only (keys checked by tests/i18n).
  const t = useTranslations("crm.pipeline" as never) as unknown as ModuleT;
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: card.id,
    disabled: !canMove,
  });
  // Mouse and touch from anywhere on the card; the keyboard from its handle (a button).
  const { onKeyDown, ...pointer } = listeners ?? {};
  const value = card.value === null ? null : formatMoney(card.value);
  return (
    <li
      ref={setNodeRef}
      data-card={card.title}
      style={
        transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined
      }
      className={cn(
        "flex touch-manipulation flex-col gap-2 rounded-lg border border-border bg-card p-3 hover:shadow-xs",
        isDragging && "relative z-30 shadow-lg",
      )}
      {...pointer}
    >
      <div className="flex items-start gap-1">
        {canMove ? (
          <button
            type="button"
            {...attributes}
            onKeyDown={onKeyDown as React.KeyboardEventHandler<HTMLButtonElement> | undefined}
            aria-label={t("drag", { title: card.title })}
            className="-ms-1 mt-0.5 flex size-6 shrink-0 cursor-grab items-center justify-center rounded-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <GripVertical aria-hidden="true" className="size-4" />
          </button>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Link
            href={`/crm/deals/${card.id}`}
            className="line-clamp-2 rounded-sm text-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {card.title}
          </Link>
          {card.contact ? (
            <span className="truncate text-xs text-muted-foreground">{card.contact}</span>
          ) : null}
        </div>
        {canMove ? (
          <Menu>
            <MenuTrigger
              data-card-menu={card.id}
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="-my-1 -me-1 size-8"
                  aria-label={t("menu", { title: card.title })}
                />
              }
            >
              <MoreHorizontal aria-hidden="true" />
            </MenuTrigger>
            <MenuContent align="end">
              <MenuGroup>
                <MenuGroupLabel>{t("moveTo")}</MenuGroupLabel>
                {columns
                  .filter((other) => other.id !== column.id)
                  .map((other) => (
                    <MenuItem key={other.id} onClick={() => onMove(card.id, other.id)}>
                      {other.name}
                    </MenuItem>
                  ))}
              </MenuGroup>
            </MenuContent>
          </Menu>
        ) : null}
      </div>
      <div className="flex items-center gap-2 text-xs">
        <span className="font-medium tabular-nums">{value ?? "—"}</span>
        {card.close ? (
          <span
            className={cn(
              "inline-flex items-center gap-1 tabular-nums",
              overdue ? "text-danger" : "text-muted-foreground",
            )}
          >
            {overdue ? <AlertCircle aria-hidden="true" className="size-3" /> : null}
            {overdue ? <span className="sr-only">{t("overdue")}</span> : null}
            {formatDate(card.close)}
          </span>
        ) : null}
        {card.owner ? (
          <span
            title={card.owner}
            className="ms-auto flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[0.625rem] font-semibold text-primary-foreground"
          >
            <span aria-hidden="true">{initialsOf(card.owner)}</span>
            <span className="sr-only">{t("owner", { name: card.owner })}</span>
          </span>
        ) : null}
      </div>
    </li>
  );
}
