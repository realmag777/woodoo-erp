// The pipeline board's logic (totals per column, moves, overdue close dates) and the groups of
// My activities — plain functions, no database.
import { describe, expect, it } from "vitest";

import { activityGroup, groupActivities } from "../activities";
import {
  boardSignature,
  columnOf,
  columnTotals,
  isOverdue,
  moveCard,
  withCardVersion,
  type PipelineColumn,
} from "../pipeline";

const card = (id: string, value: number | null) => ({
  id,
  title: `Oportunidad ${id}`,
  contact: "Talleres Ruiz S.L.",
  value,
  close: null,
  owner: null,
  version: "1",
});

const board: PipelineColumn[] = [
  { id: "new", name: "Nuevo", kind: "open", tone: "draft", cards: [card("a", 1_250_050)] },
  {
    id: "proposal",
    name: "Propuesta",
    kind: "open",
    tone: "confirmed",
    cards: [card("b", 99), card("c", null)],
  },
  { id: "won", name: "Ganado", kind: "won", tone: "paid", cards: [] },
];

describe("pipeline totals", () => {
  it("count the cards and add their expected values in cents, none counting as nothing", () => {
    expect(columnTotals(board[0]?.cards ?? [])).toEqual({ count: 1, value: 1_250_050 });
    expect(columnTotals(board[1]?.cards ?? [])).toEqual({ count: 2, value: 99 });
    expect(columnTotals([])).toEqual({ count: 0, value: 0 });
  });

  it("stay exact for large sums (integer cents)", () => {
    const cards = Array.from({ length: 1000 }, (_, i) => card(String(i), 999_999_99));
    expect(columnTotals(cards).value).toBe(99_999_999_000);
  });
});

describe("pipeline versions", () => {
  it("replace one card's version and change the board's identity with it", () => {
    const saved = withCardVersion(board, "b", "2");
    expect(saved[1]?.cards.map((c) => c.version)).toEqual(["2", "1"]);
    expect(saved[0]).toBe(board[0]);
    // A deal edited elsewhere (same columns, new version) is a new board from the server.
    expect(boardSignature(saved)).not.toBe(boardSignature(board));
    expect(boardSignature(withCardVersion(board, "zz", "9"))).toBe(boardSignature(board));
  });
});

describe("pipeline moves", () => {
  it("move a card to the top of another column, totals following", () => {
    const moved = moveCard(board, "b", "new");
    expect(moved.map((column) => column.cards.map((c) => c.id))).toEqual([["b", "a"], ["c"], []]);
    expect(columnTotals(moved[0]?.cards ?? []).value).toBe(1_250_149);
    expect(columnOf(moved, "b")?.id).toBe("new");
    // The board's identity changes with it; the original is untouched.
    expect(boardSignature(moved)).not.toBe(boardSignature(board));
    expect(columnOf(board, "b")?.id).toBe("proposal");
  });

  it("change nothing for the same column, an unknown card or an unknown column", () => {
    expect(moveCard(board, "a", "new")).toBe(board);
    expect(moveCard(board, "zz", "won")).toBe(board);
    expect(moveCard(board, "a", "nowhere")).toBe(board);
  });

  it("know a close date before today as overdue", () => {
    expect(isOverdue("2026-11-24", "2026-11-25")).toBe(true);
    expect(isOverdue("2026-11-25", "2026-11-25")).toBe(false);
    expect(isOverdue(null, "2026-11-25")).toBe(false);
  });
});

describe("my activities groups", () => {
  // 25 Nov 2026, 10:00 in Madrid (09:00 UTC).
  const now = new Date("2026-11-25T09:00:00Z");
  const zone = "Europe/Madrid";

  it("put each activity in overdue, today, upcoming or done", () => {
    expect(activityGroup({ due: "2026-11-25T08:59:00Z", done: false }, now, zone)).toBe("overdue");
    expect(activityGroup({ due: "2026-11-25T22:30:00Z", done: false }, now, zone)).toBe("today");
    // 23:30 UTC is already the 26th in Madrid.
    expect(activityGroup({ due: "2026-11-25T23:30:00Z", done: false }, now, zone)).toBe("upcoming");
    expect(activityGroup({ due: "2026-11-20T08:00:00Z", done: true }, now, zone)).toBe("done");
  });

  it("group a list, keeping its order", () => {
    const groups = groupActivities(
      [
        { id: 1, due: "2026-11-24T08:00:00Z", done: false },
        { id: 2, due: "2026-11-30T08:00:00Z", done: false },
        { id: 3, due: "2026-11-23T08:00:00Z", done: false },
        { id: 4, due: "2026-11-23T08:00:00Z", done: true },
      ],
      now,
      zone,
    );
    expect(
      Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.map((a) => a.id)])),
    ).toEqual({ overdue: [1, 3], today: [], upcoming: [2], done: [4] });
  });
});
