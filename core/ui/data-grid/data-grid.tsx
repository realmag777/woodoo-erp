"use client";

// The data grid (docs/design.md 3.2–3.5): a reusable, virtualised spreadsheet for any model.
// TanStack Table holds the column model, TanStack Virtual renders only the rows in view (fixed
// height, overscan 10); the markup, styles, keyboard and accessibility are ours. Cells show and
// edit values through the field type registry (core/fields: parsing, rules, client fields), so a
// custom field works like a built-in one. A cell edit is only a pending change (before → after,
// highlighted, revertible with Ctrl+Z); nothing is written here — the page sends the pending
// changes to the server's preview (DIRECTRICES 13.1). Roving tabindex: one cell is in the tab
// order; arrows, Home/End, Page Up/Down move, Enter/F2 or a typed character edit, Space toggles a
// yes/no or the row's selection, Delete clears, Ctrl+Enter reviews, Escape leaves the grid.
import { tableFeatures, useTable } from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";

import { inputIssue } from "../../fields/check-input";
import { formatInput, parseInput, UNREADABLE, type InputContext } from "../../fields/input";
import { cn } from "../../lib/utils";
import type { GridRow } from "../../views/bulk/types";

import {
  checkColumns,
  displayValue,
  isNumeric,
  moveCell,
  type CellPosition,
  type DisplayContext,
  type GridColumn,
  type PendingAction,
  type PendingCell,
  type PendingState,
} from "./model";

type T = (key: string, values?: Record<string, string | number>) => string;

const features = tableFeatures({});
const SELECT_WIDTH = 40;

export interface DataGridProps {
  /** The grid's accessible name (the page's title). */
  readonly label: string;
  readonly columns: readonly GridColumn[];
  /** Records matching the filter (not only the loaded ones). */
  readonly total: number;
  /** The loaded record at an index, or undefined (still loading). */
  readonly rowAt: (index: number) => GridRow | undefined;
  /** Asks for the page holding `index` (rows arrive in pages as the person scrolls). */
  readonly loadAround: (index: number) => void;
  readonly pending: PendingState;
  readonly dispatch: (action: PendingAction) => void;
  readonly isSelected: (id: string) => boolean;
  /** Toggles a row's selection; `range` extends from the last toggled row (Shift). */
  readonly toggleRow: (id: string, index: number, range: boolean) => void;
  readonly display: DisplayContext;
  readonly input: InputContext;
  readonly density: "compact" | "comfortable";
  /** Ctrl+Enter: review the pending changes. */
  readonly onReview: () => void;
  /** Escape out of the grid (to the toolbar). */
  readonly onLeave: () => void;
}

interface Editing extends CellPosition {
  readonly text: string;
}

export function DataGrid(props: DataGridProps) {
  const { columns, total, rowAt, pending, dispatch, display } = props;
  checkColumns(columns);
  const t = useTranslations("views.grid") as unknown as T;
  const tv = useTranslations("validation") as unknown as T;
  const rowHeight = props.density === "compact" ? 32 : 40;
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [active, setActive] = React.useState<CellPosition>({ row: 0, col: 1 });
  const [editing, setEditing] = React.useState<Editing | null>(null);
  const [announcement, setAnnouncement] = React.useState("");
  const focusWanted = React.useRef(false);

  // The column model (TanStack Table): the selection column, then the given columns.
  const columnDefs = React.useMemo(
    () => [
      { id: "__select", header: "" },
      ...columns.map((column) => ({ id: column.key, header: column.field.label })),
    ],
    [columns],
  );
  const data = React.useMemo(
    () => Array.from({ length: total }, (_, index) => ({ index })),
    [total],
  );
  const table = useTable({ features, columns: columnDefs, data });
  const headers = table.getHeaderGroups()[0]?.headers ?? [];
  const colCount = columnDefs.length;
  const editableCols = React.useMemo(
    () =>
      columns.flatMap((column, index) =>
        column.editable && column.field.writable ? [index + 1] : [],
      ),
    [columns],
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- the virtualizer re-renders the grid itself
  const virtualizer = useVirtualizer({
    count: total,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
  });
  const items = virtualizer.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items.at(-1)?.index ?? 0;
  React.useEffect(() => {
    if (total === 0) return;
    if (!rowAt(first)) props.loadAround(first);
    if (!rowAt(last)) props.loadAround(last);
  });

  // Widths: the selection column, then each column's own; pinned ones stick at the left.
  const template = `${SELECT_WIDTH}px ${columns.map((column) => `${column.width}px`).join(" ")}`;
  const offsets = React.useMemo(() => {
    let left = SELECT_WIDTH;
    return columns.map((column) => {
      const offset = column.pinned ? left : null;
      if (column.pinned) left += column.width;
      return offset;
    });
  }, [columns]);
  const width = SELECT_WIDTH + columns.reduce((sum, column) => sum + column.width, 0);

  const cellId = (row: number, col: number) => `grid-cell-${row}-${col}`;

  // The active cell takes the focus when the person moved it (not on every render). A row still
  // loading has no cell yet: the grid's scroll area holds the focus (and the keys) until it comes.
  React.useEffect(() => {
    if (!focusWanted.current || editing) return;
    const cell = document.getElementById(cellId(active.row, active.col));
    if (cell) {
      focusWanted.current = false;
      cell.focus({ preventScroll: true });
    } else if (document.activeElement !== scrollRef.current) {
      scrollRef.current?.focus({ preventScroll: true });
    }
  });

  function go(position: CellPosition) {
    setActive(position);
    focusWanted.current = true;
    virtualizer.scrollToIndex(position.row, { align: "auto" });
  }

  function valueOf(row: GridRow, key: string): unknown {
    const cell = pending.cells[row.id]?.[key];
    return cell ? cell.after : row.values[key];
  }

  function commit(row: GridRow, column: GridColumn, raw: string | boolean | null) {
    const field = column.field;
    const before = row.values[column.key];
    let cell: PendingCell;
    if (typeof raw === "boolean" || raw === null) {
      cell = { before, after: raw };
    } else {
      const parsed = parseInput(field, raw, props.input);
      const issue = inputIssue(field, raw, props.input);
      cell = issue
        ? {
            before,
            after: parsed === UNREADABLE ? before : parsed,
            raw,
            error: tv(issue.rule, issue.params as Record<string, number>),
          }
        : { before, after: parsed };
    }
    dispatch({ type: "set", row: row.id, key: column.key, cell });
    setAnnouncement(
      cell.error
        ? t("invalid", { field: field.label, message: cell.error })
        : t("announce", {
            field: field.label,
            before: displayValue(field, before, display) || "—",
            after: displayValue(field, cell.after, display) || "—",
          }),
    );
  }

  function startEditing(position: CellPosition, text?: string) {
    const column = columns[position.col - 1];
    const row = rowAt(position.row);
    if (!column || !row || !column.editable || !column.field.writable) return;
    if (column.field.type === "boolean") {
      commit(row, column, valueOf(row, column.key) !== true);
      return;
    }
    const pendingCell = pending.cells[row.id]?.[column.key];
    const initial =
      text ?? pendingCell?.raw ?? formatInput(column.field, valueOf(row, column.key), props.input);
    setEditing({ ...position, text: initial });
  }

  function finishEditing(text: string, then: CellPosition | null) {
    if (!editing) return;
    const column = columns[editing.col - 1];
    const row = rowAt(editing.row);
    setEditing(null);
    if (column && row) commit(row, column, text);
    go(then ?? { row: editing.row, col: editing.col });
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (editing) return;
    const ctrl = event.ctrlKey || event.metaKey;
    const column = columns[active.col - 1];
    const row = rowAt(active.row);
    if (ctrl && event.key === "Enter") {
      event.preventDefault();
      props.onReview();
      return;
    }
    if (ctrl && (event.key === "z" || event.key === "Z")) {
      event.preventDefault();
      dispatch({ type: "undo" });
      setAnnouncement(t("reverted"));
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      props.onLeave();
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      if (!row) return;
      if (active.col === 0 || event.shiftKey) props.toggleRow(row.id, active.row, false);
      else if (column?.field.type === "boolean") startEditing(active);
      return;
    }
    if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      if (active.col === 0 && row) props.toggleRow(row.id, active.row, false);
      else startEditing(active);
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && row && column) {
      if (!column.editable || !column.field.writable || column.field.required) return;
      event.preventDefault();
      commit(row, column, null);
      return;
    }
    const next = moveCell(
      active,
      event.key,
      { shift: event.shiftKey, ctrl },
      { rows: total, cols: colCount, page: Math.max(1, items.length - 2), editable: editableCols },
    );
    if (next) {
      event.preventDefault();
      go(next);
      return;
    }
    // A printable character starts editing with it (design.md 3.4).
    if (
      event.key.length === 1 &&
      !ctrl &&
      !event.altKey &&
      column?.editable &&
      column.field.writable &&
      ["text", "longtext", "email", "phone", "number", "money", "percent", "date"].includes(
        column.field.type,
      )
    ) {
      event.preventDefault();
      startEditing(active, event.key);
    }
  }

  const tone = (cell: PendingCell | undefined) =>
    cell?.error
      ? "bg-danger-soft shadow-[inset_0_0_0_1px_var(--danger)]"
      : cell
        ? "bg-grid-pending shadow-[inset_2px_0_0_0_var(--warning)]"
        : "bg-card";

  return (
    <div className="flex min-w-0 flex-col">
      <div
        ref={scrollRef}
        tabIndex={-1}
        className="relative h-[min(70dvh,640px)] min-h-64 overflow-auto rounded-lg border border-border bg-card outline-none"
        onKeyDown={onKeyDown}
      >
        <div
          role="grid"
          aria-label={props.label}
          aria-rowcount={total + 1}
          aria-colcount={colCount}
          aria-multiselectable="true"
          className="relative text-sm"
          style={{ width, height: virtualizer.getTotalSize() + 36 }}
        >
          <div
            role="row"
            aria-rowindex={1}
            className="sticky top-0 z-20 grid h-9 border-b border-border bg-card"
            style={{ gridTemplateColumns: template }}
          >
            {headers.map((header, index) => {
              const column = columns[index - 1];
              const left = index === 0 ? 0 : offsets[index - 1];
              return (
                <div
                  key={header.id}
                  role="columnheader"
                  aria-colindex={index + 1}
                  title={column?.field.label}
                  className={cn(
                    "flex min-w-0 items-center gap-1 border-e border-border px-2 text-xs font-medium text-muted-foreground",
                    column && isNumeric(column.field) ? "justify-end" : undefined,
                    (index === 0 || left !== null) && "sticky z-10 bg-card",
                  )}
                  style={index === 0 || left !== null ? { left: left ?? 0 } : undefined}
                >
                  {index === 0 ? (
                    <span className="sr-only">{t("selection")}</span>
                  ) : (
                    <>
                      <span className="truncate">{column?.field.label}</span>
                      {column?.editable && column.field.writable ? (
                        <Pencil aria-label={t("editable")} className="size-3 shrink-0" />
                      ) : null}
                    </>
                  )}
                </div>
              );
            })}
          </div>
          {items.map((item) => {
            const row = rowAt(item.index);
            const selected = row ? props.isSelected(row.id) : false;
            return (
              <div
                key={item.key}
                role="row"
                aria-rowindex={item.index + 2}
                aria-selected={row ? selected : undefined}
                data-row={row?.title}
                className="absolute inset-x-0 top-0 grid border-b border-border"
                style={{
                  gridTemplateColumns: template,
                  height: rowHeight,
                  transform: `translateY(${item.start + 36}px)`,
                }}
              >
                {row ? (
                  <>
                    <GridCell
                      id={cellId(item.index, 0)}
                      col={0}
                      active={active.row === item.index && active.col === 0}
                      onFocus={() => setActive({ row: item.index, col: 0 })}
                      className={cn(
                        "sticky left-0 z-10 justify-center",
                        selected ? "bg-grid-selected" : "bg-card",
                      )}
                    >
                      <input
                        type="checkbox"
                        tabIndex={-1}
                        checked={selected}
                        aria-label={t("selectRow", { title: row.title })}
                        className="size-4 accent-primary"
                        onChange={() => undefined}
                        onClick={(event) => {
                          event.stopPropagation();
                          props.toggleRow(row.id, item.index, event.shiftKey);
                        }}
                      />
                    </GridCell>
                    {columns.map((column, index) => {
                      const col = index + 1;
                      const cell = pending.cells[row.id]?.[column.key];
                      const value = cell ? cell.after : row.values[column.key];
                      const left = offsets[index];
                      const isActive = active.row === item.index && active.col === col;
                      const isEditing = editing?.row === item.index && editing.col === col;
                      const shown = cell?.error
                        ? (cell.raw ?? "")
                        : displayValue(column.field, value, display);
                      const before =
                        displayValue(column.field, row.values[column.key], display) || "—";
                      return (
                        <GridCell
                          key={column.key}
                          id={cellId(item.index, col)}
                          col={col}
                          active={isActive}
                          onFocus={() => setActive({ row: item.index, col })}
                          onDoubleClick={() => startEditing({ row: item.index, col })}
                          invalid={!!cell?.error}
                          pending={!!cell}
                          title={cell ? (cell.error ?? t("before", { value: before })) : shown}
                          description={
                            cell ? (cell.error ?? t("before", { value: before })) : undefined
                          }
                          className={cn(
                            tone(cell),
                            isNumeric(column.field) && "justify-end tabular-nums",
                            left !== null && left !== undefined && "sticky z-10",
                            isEditing && "bg-card p-0",
                          )}
                          style={left !== null && left !== undefined ? { left } : undefined}
                        >
                          {isEditing ? (
                            <CellEditor
                              column={column}
                              text={editing.text}
                              onDone={(text, key, shift) => {
                                const move =
                                  key === "Enter"
                                    ? { row: Math.min(item.index + 1, total - 1), col }
                                    : key === "Tab"
                                      ? moveCell(
                                          { row: item.index, col },
                                          "Tab",
                                          { shift },
                                          {
                                            rows: total,
                                            cols: colCount,
                                            page: 1,
                                            editable: editableCols,
                                          },
                                        )
                                      : null;
                                finishEditing(text, move);
                              }}
                              onCancel={() => {
                                setEditing(null);
                                go({ row: item.index, col });
                              }}
                            />
                          ) : (
                            <span className="min-w-0 truncate">{shown}</span>
                          )}
                          {cell && !isEditing ? (
                            <span
                              aria-hidden="true"
                              className={cn(
                                "absolute end-0.5 top-0.5 size-1.5 rounded-full",
                                cell.error ? "bg-danger" : "bg-warning",
                              )}
                            />
                          ) : null}
                        </GridCell>
                      );
                    })}
                  </>
                ) : (
                  <div
                    role="gridcell"
                    aria-busy="true"
                    className="col-span-full flex items-center px-2"
                  >
                    <span className="h-3 w-2/3 animate-pulse rounded-sm bg-muted" />
                    <span className="sr-only">{t("loading")}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

function GridCell({
  id,
  col,
  active,
  onFocus,
  onDoubleClick,
  invalid,
  pending,
  title,
  description,
  className,
  style,
  children,
}: {
  id: string;
  col: number;
  active: boolean;
  onFocus: () => void;
  onDoubleClick?: () => void;
  invalid?: boolean;
  pending?: boolean;
  title?: string;
  description?: string;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  return (
    <div
      id={id}
      role="gridcell"
      aria-colindex={col + 1}
      tabIndex={active ? 0 : -1}
      aria-invalid={invalid || undefined}
      data-pending={pending ? "" : undefined}
      title={title}
      onFocus={onFocus}
      onDoubleClick={onDoubleClick}
      className={cn(
        "relative flex min-w-0 items-center border-e border-border px-2 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        className,
      )}
      style={style}
    >
      {children}
      {description ? <span className="sr-only">{description}</span> : null}
    </div>
  );
}

/** The editor of one cell: a text input, or a list for choices and relations. */
function CellEditor({
  column,
  text,
  onDone,
  onCancel,
}: {
  column: GridColumn;
  text: string;
  onDone: (text: string, key: "Enter" | "Tab" | "blur", shift: boolean) => void;
  onCancel: () => void;
}) {
  const field = column.field;
  const done = React.useRef(false);
  const finish = (value: string, key: "Enter" | "Tab" | "blur", shift = false) => {
    if (done.current) return;
    done.current = true;
    onDone(value, key, shift);
  };
  const keys = (event: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      done.current = true;
      onCancel();
    } else if (event.key === "Enter") {
      event.preventDefault();
      finish(event.currentTarget.value, "Enter");
    } else if (event.key === "Tab") {
      event.preventDefault();
      finish(event.currentTarget.value, "Tab", event.shiftKey);
    } else if (event.key === "ArrowDown" && event.altKey && "showPicker" in event.currentTarget) {
      (event.currentTarget as HTMLSelectElement).showPicker?.();
    }
  };
  const className =
    "h-full w-full min-w-0 bg-card px-2 text-sm outline-2 -outline-offset-2 outline-ring";
  const options =
    field.type === "choice"
      ? field.options
      : field.type === "relation"
        ? (field.relationOptions ?? [])
        : null;
  if (options) {
    return (
      <select
        autoFocus
        aria-label={field.label}
        defaultValue={text}
        className={className}
        onKeyDown={keys}
        onChange={(event) => finish(event.currentTarget.value, "blur")}
        onBlur={(event) => finish(event.currentTarget.value, "blur")}
      >
        {field.required ? null : <option value="">—</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      autoFocus
      aria-label={field.label}
      defaultValue={text}
      inputMode={isNumeric(field) ? "decimal" : undefined}
      className={cn(className, isNumeric(field) && "text-end tabular-nums")}
      onKeyDown={keys}
      onBlur={(event) => finish(event.currentTarget.value, "blur")}
      onFocus={(event) => {
        // A typed first character stays; otherwise the whole value is selected.
        if (event.currentTarget.value.length > 1) event.currentTarget.select();
        else event.currentTarget.setSelectionRange(1, 1);
      }}
    />
  );
}
