// The pipeline board's data (docs/design.md 11.5), plain and shared by the page (server) and the
// board (browser): stages as columns in their order, deals as cards, the totals of each column
// (count and expected value in cents), and the move of a card to another column — what the board
// shows at once, before the server confirms (and puts back if it refuses).
import type { StatusTone } from "@/core/fields/types";

import type { StageKind } from "./models/stage";

export interface PipelineCard {
  readonly id: string;
  readonly title: string;
  readonly contact: string;
  /** Integer cents, or null when not set. */
  readonly value: number | null;
  /** YYYY-MM-DD, or null. */
  readonly close: string | null;
  readonly owner: string | null;
  /** The deal's version as loaded: a move carries it (the core's stale-write check). */
  readonly version: string;
}

export interface PipelineColumn {
  readonly id: string;
  readonly name: string;
  readonly kind: StageKind;
  readonly tone: StatusTone;
  readonly cards: readonly PipelineCard[];
}

export interface ColumnTotals {
  readonly count: number;
  /** Sum of the expected values in cents (cards without a value count as nothing). */
  readonly value: number;
}

export function columnTotals(cards: readonly Pick<PipelineCard, "value">[]): ColumnTotals {
  return {
    count: cards.length,
    value: cards.reduce((sum, card) => sum + (card.value ?? 0), 0),
  };
}

/** The column that holds a card, or undefined. */
export function columnOf(
  columns: readonly PipelineColumn[],
  cardId: string,
): PipelineColumn | undefined {
  return columns.find((column) => column.cards.some((card) => card.id === cardId));
}

/** The board with a card moved to the top of another column (unchanged when nothing moves). */
export function moveCard(
  columns: readonly PipelineColumn[],
  cardId: string,
  toColumn: string,
): readonly PipelineColumn[] {
  const from = columnOf(columns, cardId);
  const card = from?.cards.find((candidate) => candidate.id === cardId);
  if (!from || !card || from.id === toColumn || !columns.some((c) => c.id === toColumn)) {
    return columns;
  }
  return columns.map((column) =>
    column.id === from.id
      ? { ...column, cards: column.cards.filter((candidate) => candidate.id !== cardId) }
      : column.id === toColumn
        ? { ...column, cards: [card, ...column.cards] }
        : column,
  );
}

/** Whether a close date (YYYY-MM-DD) is before `today` (YYYY-MM-DD, the company's day). */
export function isOverdue(close: string | null, today: string): boolean {
  return close !== null && close < today;
}

/** The board with one card's version replaced (after its move was saved). */
export function withCardVersion(
  columns: readonly PipelineColumn[],
  cardId: string,
  version: string,
): readonly PipelineColumn[] {
  return columns.map((column) =>
    column.cards.some((card) => card.id === cardId)
      ? {
          ...column,
          cards: column.cards.map((card) => (card.id === cardId ? { ...card, version } : card)),
        }
      : column,
  );
}

/**
 * The board's identity: a new one from the server replaces the board's own moves — also when only
 * a deal's version changed (edited elsewhere), so the next move carries the version shown.
 */
export function boardSignature(columns: readonly PipelineColumn[]): string {
  return columns
    .map(
      (column) =>
        `${column.id}:${column.cards.map((card) => `${card.id}@${card.version}`).join(",")}`,
    )
    .join("|");
}
