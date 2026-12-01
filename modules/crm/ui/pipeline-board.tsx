"use client";

// The pipeline board (docs/design.md 11.5, 13.3, 13.4, 13.6): one column per stage — its name in
// the stage's colour, the number of deals and the sum of their expected values in the active
// locale — and one card per deal. A card moves by drag (mouse, touch after a short press, or the
// keyboard: Space lifts its handle, ←/→ change column, Space drops, Escape cancels; every step is
// announced) or with its "Move to…" menu. Each move is one save of the deal through the record
// service (one operation): the card moves at once, the toast "Moved to …" offers Undo (the undo
// preview), and a refusal puts the card back with the reason. Moving into a lost stage first asks
// for the lost reason. The board scrolls sideways inside itself, so the page never does.
// Every move carries the deal's version (stale-write check); the board keeps versions current
// itself — after its own saves and after an applied undo of one of its moves, which puts the card
// back at once — so the next move is never refused for a refresh that has not landed yet. After a
// move the card's menu button takes the focus once the card is in its new column and the menu that
// chose the move has closed (a focus request the card honours, design.md 13.6).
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
import { initialSaveState, type WrittenRecordView } from "@/core/views/save-state";

import {
  columnOf,
  columnTotals,
  isOverdue,
  moveCard,
  withCardVersion,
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

/** "Focus the menu button of this card": a new request per move (`at`). */
interface FocusRequest {
  readonly cardId: string;
  readonly at: number;
}

/**
 * Whether the focus is somewhere a person put it: not lost to the page (a removed element, the
 * body) and not inside a menu that is closing or one of its focus guards.
 */
function focusIsSettled(active: Element | null): boolean {
  return (
    active instanceof HTMLElement &&
    active.isConnected &&
    active !== document.body &&
    !active.hasAttribute("data-floating-ui-focus-guard") &&
    active.closest('[role="menu"]') === null
  );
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
  // A new board from the server (after a save, an undo, a refresh) replaces the local one — but
  // not in the middle of a drag: a refresh landing then would reflow the columns under the lifted
  // card (dnd-kit measures them while it moves); it is applied when the card is dropped.
  const [seen, setSeen] = React.useState(props.signature);
  const [dragging, setDragging] = React.useState(false);
  if (seen !== props.signature && !dragging) {
    setSeen(props.signature);
    setColumns(props.columns);
  }
  const [asking, setAsking] = React.useState<Asking | null>(null);
  const [reason, setReason] = React.useState("");
  const [reasonError, setReasonError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [undoOf, setUndoOf] = React.useState<string | null>(null);
  // The moves this board saved, by operation: an applied undo of one puts the card back at once,
  // with the version the undo answered (before the refresh lands, design.md 13.3).
  const saved = React.useRef(new Map<string, { cardId: string; from: string }>());
  // After a move the card is in another column, remounted: its menu button takes the focus once
  // it is there and the menu that chose the move has closed (13.6). A request per move, honoured
  // by the card (Card `focusRequest`).
  const [focusRequest, setFocusRequest] = React.useState<FocusRequest | null>(null);
  const requestFocus = (cardId: string) => setFocusRequest({ cardId, at: Date.now() });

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
  async function commit(
    cardId: string,
    toColumn: string,
    lostReason: string | null,
    base: readonly PipelineColumn[] = columns,
  ) {
    const before = base;
    const target = base.find((column) => column.id === toColumn);
    const origin = columnOf(base, cardId);
    const version = base
      .flatMap((column) => column.cards)
      .find((card) => card.id === cardId)?.version;
    setColumns(moveCard(base, cardId, toColumn));
    // A move from the lost reason's dialog gets the focus back from the dialog (its finalFocus).
    if (lostReason === null) requestFocus(cardId);
    const form = new FormData();
    form.set("__subject", "crm.deal");
    form.set("__id", cardId);
    form.set("__fields", lostReason === null ? "stage" : "stage,lost_reason");
    form.set("stage", toColumn);
    // The version the person saw: a deal changed meanwhile is refused (stale-write check).
    if (version) form.set("__version", version);
    if (lostReason !== null) form.set("lost_reason", lostReason);
    setSaving(true);
    try {
      const state = await props.save(initialSaveState, form);
      if (state.status === "saved" || state.status === "unchanged") {
        setAsking(null);
        const newVersion = state.version;
        if (newVersion) setColumns((current) => withCardVersion(current, cardId, newVersion));
        if (state.operationId) {
          const operationId = state.operationId;
          if (origin) saved.current.set(operationId, { cardId, from: origin.id });
          const toastId: string = toast.add({
            title: t("moved", { stage: target?.name ?? "" }),
            type: "success",
            timeout: TOAST_WITH_ACTION_MS,
            actionProps: {
              children: tf("undo"),
              onClick: () => {
                toast.close(toastId);
                undoCard.current = cardId;
                setUndoOf(operationId);
              },
            },
          });
        }
        router.refresh();
        return;
      }
      setColumns(before);
      const fieldError = state.fieldErrors?.lost_reason?.[0];
      if (lostReason !== null && fieldError) {
        setReasonError(fieldError);
        return;
      }
      setAsking(null);
      if (lostReason === null) requestFocus(cardId);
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

  function move(cardId: string, toColumn: string, base: readonly PipelineColumn[] = columns) {
    const from = columnOf(base, cardId);
    const target = base.find((column) => column.id === toColumn);
    if (!from || !target || from.id === toColumn) return;
    if (target.kind === "lost") {
      setReason("");
      setReasonError(null);
      lostCard.current = cardId;
      setAsking({ cardId, toColumn });
      return;
    }
    void commit(cardId, toColumn, null, base);
  }

  /** The board a drop moves on: the server's, when one arrived during the drag. */
  function afterDrag(): readonly PipelineColumn[] {
    setDragging(false);
    if (seen === props.signature) return columns;
    setSeen(props.signature);
    setColumns(props.columns);
    return props.columns;
  }

  function onDragEnd(event: DragEndEvent) {
    const base = afterDrag();
    if (event.over) move(String(event.active.id), String(event.over.id), base);
  }

  /** An applied undo of one of this board's moves: the card goes back with its new version. */
  function undone(operationId: string, records: readonly WrittenRecordView[]) {
    const moved = saved.current.get(operationId);
    if (!moved) return;
    saved.current.delete(operationId);
    const record = records.find((written) => written.id === moved.cardId);
    setColumns((current) => {
      const back = moveCard(current, moved.cardId, moved.from);
      return record?.version ? withCardVersion(back, moved.cardId, record.version) : back;
    });
  }

  /** The menu button of a card where it is now (a dialog's finalFocus), or the dialog's default. */
  const menuOf = (cardId: string | null) =>
    (cardId && document.querySelector<HTMLElement>(`[data-card-menu="${CSS.escape(cardId)}"]`)) ||
    true;
  // The card a dialog is about: the lost reason's, the undo's.
  const lostCard = React.useRef<string | null>(null);
  const undoCard = React.useRef<string | null>(null);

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
        onDragStart={() => setDragging(true)}
        onDragEnd={onDragEnd}
        onDragCancel={() => void afterDrag()}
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
              focusRequest={focusRequest}
              onFocused={() => setFocusRequest(null)}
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
        <DialogContent
          closeLabel={tc("close")}
          className="md:max-w-[480px]"
          finalFocus={() => menuOf(lostCard.current)}
        >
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
        returnFocus={() => {
          const button = menuOf(undoCard.current);
          return button === true ? null : button;
        }}
        onApplied={(result) => {
          if (undoOf) undone(undoOf, result.records ?? []);
        }}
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
  focusRequest,
  onFocused,
}: {
  column: PipelineColumn;
  columns: readonly PipelineColumn[];
  canMove: boolean;
  today: string;
  totals: string;
  formatDate: (date: string) => string;
  formatMoney: (cents: number) => string;
  onMove: (cardId: string, toColumn: string) => void;
  focusRequest: FocusRequest | null;
  onFocused: () => void;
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
        // From 1280 px the five stages share the width instead of scrolling (C10).
        "flex w-72 shrink-0 snap-start flex-col gap-2 rounded-lg border border-border bg-muted/40 p-2 xl:w-0 xl:min-w-40 xl:flex-1",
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
              focusRequest={focusRequest?.cardId === card.id ? focusRequest.at : null}
              onFocused={onFocused}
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
  focusRequest,
  onFocused,
}: {
  card: PipelineCard;
  column: PipelineColumn;
  columns: readonly PipelineColumn[];
  canMove: boolean;
  overdue: boolean;
  formatDate: (date: string) => string;
  formatMoney: (cents: number) => string;
  onMove: (cardId: string, toColumn: string) => void;
  /** Set (a request's time) when this card's menu button should take the focus. */
  focusRequest: number | null;
  onFocused: () => void;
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
  const menuButton = React.useRef<HTMLButtonElement>(null);
  // A move chosen in this card's menu: the menu does not hand the focus back on closing (the card
  // is leaving its column); the board's focus request does, on the card in its new place.
  const choseMove = React.useRef(false);
  const focused = React.useRef(onFocused);
  React.useEffect(() => {
    focused.current = onFocused;
  });
  React.useEffect(() => {
    if (focusRequest === null) return;
    // The card may just have mounted in its new column while the menu that chose the move is
    // still closing (and may move the focus on its way out): the button takes the focus, and takes
    // it back while it is lost, until it has held for a few frames — or the person has put the
    // focus somewhere else.
    let frame = 0;
    let held = 0;
    let handle = 0;
    const step = () => {
      const button = menuButton.current;
      const active = document.activeElement;
      if (button && active === button) {
        held += 1;
        if (held >= 3) return focused.current();
      } else if (button && !focusIsSettled(active)) {
        button.focus({ preventScroll: false });
        held = 0;
      } else {
        return focused.current();
      }
      frame += 1;
      if (frame < 60) handle = requestAnimationFrame(step);
      else focused.current();
    };
    step();
    return () => cancelAnimationFrame(handle);
  }, [focusRequest]);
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
          {/* Narrow columns cut names: the full title and customer on hover (round 2, C07). */}
          <Link
            href={`/crm/deals/${card.id}`}
            title={card.title}
            className="line-clamp-2 rounded-sm text-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {card.title}
          </Link>
          {card.contact ? (
            <span title={card.contact} className="truncate text-xs text-muted-foreground">
              {card.contact}
            </span>
          ) : null}
        </div>
        {canMove ? (
          <Menu
            onOpenChange={(open) => {
              if (open) choseMove.current = false;
            }}
          >
            <MenuTrigger
              data-card-menu={card.id}
              render={
                <Button
                  ref={menuButton}
                  variant="ghost"
                  size="icon"
                  className="-my-1 -me-1 size-8"
                  aria-label={t("menu", { title: card.title })}
                />
              }
            >
              <MoreHorizontal aria-hidden="true" />
            </MenuTrigger>
            <MenuContent align="end" finalFocus={() => !choseMove.current}>
              <MenuGroup>
                <MenuGroupLabel>{t("moveTo")}</MenuGroupLabel>
                {columns
                  .filter((other) => other.id !== column.id)
                  .map((other) => (
                    <MenuItem
                      key={other.id}
                      onClick={() => {
                        choseMove.current = true;
                        onMove(card.id, other.id);
                      }}
                    >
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
