// The logic of the data grid (docs/design.md 3.2–3.5) that needs no DOM: its columns and their
// limit (at most 8 editable), the keyboard map's moves, the pending changes (before → after per
// record and field, with the last change revertible), and how a value shows in a cell. Shared by
// the grid component and its unit tests.
import type { ClientField } from "../../fields/client";
import type { Formatters } from "../../i18n/format";

/** Most editable columns a grid may have (design.md 3.3). */
export const MAX_EDITABLE_COLUMNS = 8;

export interface GridColumn {
  readonly key: string;
  readonly field: ClientField;
  readonly editable: boolean;
  /** Width in px. */
  readonly width: number;
  /** Pinned at the left with the selection column (the record's identity). */
  readonly pinned?: boolean;
}

/** Refuses a grid with more than 8 editable columns (a definition error, not input). */
export function checkColumns(columns: readonly GridColumn[]): readonly GridColumn[] {
  const editable = columns.filter((column) => column.editable).length;
  if (editable > MAX_EDITABLE_COLUMNS) {
    throw new Error(`a grid has at most ${MAX_EDITABLE_COLUMNS} editable columns, not ${editable}`);
  }
  return columns;
}

/** A cell: the row's index (0 = first record) and the column's (0 = the selection column). */
export interface CellPosition {
  readonly row: number;
  readonly col: number;
}

export interface GridSize {
  readonly rows: number;
  /** Columns including the selection column. */
  readonly cols: number;
  /** Rows a viewport shows (Page Up / Page Down). */
  readonly page: number;
  /** Column indexes that may be edited, in order. */
  readonly editable: readonly number[];
}

const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));

/**
 * Where a navigation key moves the active cell (design.md 3.4), or null when the key does not move
 * it. Tab and Shift+Tab go through the editable cells of the row, then to the next or previous
 * row's; at the very first or last editable cell they leave the grid (null).
 */
export function moveCell(
  position: CellPosition,
  key: string,
  modifiers: { readonly shift?: boolean; readonly ctrl?: boolean },
  size: GridSize,
): CellPosition | null {
  if (size.rows === 0) return null;
  const lastRow = size.rows - 1;
  const lastCol = size.cols - 1;
  const { row, col } = position;
  switch (key) {
    case "ArrowUp":
      return { row: clamp(row - 1, lastRow), col };
    case "ArrowDown":
      return { row: clamp(row + 1, lastRow), col };
    case "ArrowLeft":
      return { row, col: clamp(col - 1, lastCol) };
    case "ArrowRight":
      return { row, col: clamp(col + 1, lastCol) };
    case "Home":
      return modifiers.ctrl ? { row: 0, col: 0 } : { row, col: 0 };
    case "End":
      return modifiers.ctrl ? { row: lastRow, col: lastCol } : { row, col: lastCol };
    case "PageUp":
      return { row: clamp(row - size.page, lastRow), col };
    case "PageDown":
      return { row: clamp(row + size.page, lastRow), col };
    case "Tab": {
      if (size.editable.length === 0) return null;
      const order = size.editable;
      if (!modifiers.shift) {
        const next = order.find((index) => index > col);
        if (next !== undefined) return { row, col: next };
        return row < lastRow ? { row: row + 1, col: order[0] as number } : null;
      }
      const previous = [...order].reverse().find((index) => index < col);
      if (previous !== undefined) return { row, col: previous };
      return row > 0 ? { row: row - 1, col: order[order.length - 1] as number } : null;
    }
    default:
      return null;
  }
}

// --- Pending changes ------------------------------------------------------------------------------

export interface PendingCell {
  /** The value loaded from the server (display only: the server recomputes before-values). */
  readonly before: unknown;
  readonly after: unknown;
  /** What was typed, when it could not be read or is not valid. */
  readonly raw?: string;
  /** The problem with `raw` (a translated message): blocks the review. */
  readonly error?: string;
}

export interface PendingState {
  readonly cells: Readonly<Record<string, Readonly<Record<string, PendingCell>>>>;
  /** Changes in order, for Ctrl+Z: the record, the field and what the cell held before. */
  readonly history: readonly {
    readonly row: string;
    readonly key: string;
    readonly previous: PendingCell | null;
  }[];
}

export const emptyPending: PendingState = { cells: {}, history: [] };

export type PendingAction =
  | { readonly type: "set"; readonly row: string; readonly key: string; readonly cell: PendingCell }
  | { readonly type: "undo" }
  | { readonly type: "clear" };

/** Same value for pending purposes (lists and objects by content). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if ((a === null || a === undefined || a === "") && (b === null || b === undefined || b === "")) {
    return true;
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

function withCell(
  cells: PendingState["cells"],
  row: string,
  key: string,
  cell: PendingCell | null,
): PendingState["cells"] {
  const current = { ...(cells[row] ?? {}) };
  if (cell) current[key] = cell;
  else delete current[key];
  const next = { ...cells };
  if (Object.keys(current).length > 0) next[row] = current;
  else delete next[row];
  return next;
}

export function pendingReducer(state: PendingState, action: PendingAction): PendingState {
  switch (action.type) {
    case "set": {
      const previous = state.cells[action.row]?.[action.key] ?? null;
      // Back to the loaded value, and valid: no pending change any more (design.md 3.5).
      const cell =
        !action.cell.error && sameValue(action.cell.before, action.cell.after) ? null : action.cell;
      if (cell === null && previous === null) return state;
      return {
        cells: withCell(state.cells, action.row, action.key, cell),
        history: [...state.history, { row: action.row, key: action.key, previous }].slice(-500),
      };
    }
    case "undo": {
      const last = state.history.at(-1);
      if (!last) return state;
      return {
        cells: withCell(state.cells, last.row, last.key, last.previous),
        history: state.history.slice(0, -1),
      };
    }
    case "clear":
      return emptyPending;
  }
}

export interface PendingSummary {
  readonly changes: number;
  readonly records: number;
  readonly invalid: number;
}

export function summarize(state: PendingState): PendingSummary {
  const rows = Object.values(state.cells);
  const cells = rows.flatMap((row) => Object.values(row));
  return {
    changes: cells.length,
    records: rows.length,
    invalid: cells.filter((cell) => cell.error).length,
  };
}

/** The pending edits as the server's preview takes them: per record, its version and values. */
export function pendingEdits(
  state: PendingState,
  versionOf: (row: string) => string | undefined,
): { id: string; version: string; values: Record<string, unknown> }[] {
  return Object.entries(state.cells).flatMap(([id, cells]) => {
    const version = versionOf(id);
    if (!version) return [];
    return [
      {
        id,
        version,
        values: Object.fromEntries(Object.entries(cells).map(([key, cell]) => [key, cell.after])),
      },
    ];
  });
}

// --- Display ------------------------------------------------------------------------------------

export interface DisplayContext {
  readonly formatters: Formatters;
  readonly yes: string;
  readonly no: string;
  /** Titles of related records by id. */
  readonly titles: Readonly<Record<string, string>>;
}

/** A value as a cell shows it, in the active locale. */
export function displayValue(field: ClientField, value: unknown, context: DisplayContext): string {
  if (value === null || value === undefined || value === "") return "";
  const { formatters } = context;
  switch (field.type) {
    case "money":
      return typeof value === "number" ? formatters.money(value, field.currency ?? "EUR") : "";
    case "number":
      return typeof value === "number"
        ? formatters.number(value, { maximumFractionDigits: field.scale ?? 2 })
        : "";
    case "percent":
      return typeof value === "number" ? formatters.percent(value / 100, field.scale ?? 2) : "";
    case "date":
      return typeof value === "string" ? formatters.date(`${value}T12:00:00Z`) : "";
    case "datetime":
      return typeof value === "string" ? formatters.dateTime(value) : "";
    case "boolean":
      return value === true ? context.yes : context.no;
    case "choice":
      return field.options.find((option) => option.value === value)?.label ?? String(value);
    case "multichoice":
      return Array.isArray(value)
        ? value
            .map((item) => field.options.find((option) => option.value === item)?.label ?? item)
            .join(", ")
        : "";
    case "relation":
      return typeof value === "string"
        ? (context.titles[value] ??
            field.relationOptions?.find((option) => option.value === value)?.label ??
            "")
        : "";
    case "tags":
      return Array.isArray(value) ? value.join(", ") : "";
    default:
      return String(value);
  }
}

/** Numbers, money and percentages align right with tabular figures (design.md 3.2). */
export function isNumeric(field: ClientField): boolean {
  return field.type === "number" || field.type === "money" || field.type === "percent";
}
