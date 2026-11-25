// The palette's record search with fake ports (DIRECTRICES 2.4, 14.2, 14.3): input checks, the
// per-person rate limit before any query, models skipped without read permission or with their
// module off, limits per model and in total, one failing model not hiding the rest. The real
// query against the database: tests/integration/palette-search.test.ts.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../logger", () => ({ logger: { error: vi.fn() } }));

import type { Actor } from "../db/actor";
import type { Engine } from "../engine";
import type { ModelDefinition } from "../models/types";

import { paletteSearchBucket, paletteSearchLimit, paletteSubjects, searchPalette } from "./search";
import { PALETTE_RESULTS_MAX, PALETTE_RESULTS_PER_MODEL } from "./types";

const actor: Actor = { kind: "human", userId: "00000000-0000-4000-8000-000000000001" };

function model(subject: string, extra: Partial<ModelDefinition> = {}): ModelDefinition {
  return {
    subject,
    label: { singular: `${subject}.singular`, plural: `${subject}.plural` },
    recordPath: `/${subject.replace(".", "/")}`,
    paletteSearch: true,
    ...extra,
  } as ModelDefinition;
}

function fakeEngine(models: ModelDefinition[], options: { off?: string[]; fail?: string[] } = {}) {
  const searchTitles = vi.fn(async (_actor: Actor, subject: string, _q: string, limit: number) => {
    if (options.fail?.includes(subject)) throw new Error("boom");
    return Array.from({ length: limit + 3 }, (_, i) => ({
      id: `${subject}-${i}`,
      title: `T${i}`,
    })).slice(0, limit);
  });
  const engine = {
    models: {
      all: () => models,
      require: (subject: string) => models.find((m) => m.subject === subject) as ModelDefinition,
    },
    data: { searchTitles },
    isAvailable: (subject: string) => !options.off?.includes(subject),
  } as unknown as Pick<Engine, "models" | "data" | "isAvailable">;
  return { engine, searchTitles };
}

function deps(
  engine: Pick<Engine, "models" | "data" | "isAvailable">,
  readable: (subject: string) => boolean = () => true,
  allowed = true,
) {
  return {
    engine,
    can: vi.fn(async (_actor: Actor, subject: string) => readable(subject)),
    rateLimit: vi.fn(async () => allowed),
    label: (key: string) => `L:${key}`,
  };
}

describe("palette search", () => {
  it("lists the searchable models with a record path only", () => {
    const { engine } = fakeEngine([
      model("core.user"),
      model("crm.contact", { paletteSearch: false }),
      model("crm.deal", { paletteSearch: undefined } as never),
      model("crm.note", { recordPath: undefined } as never),
    ]);
    expect(paletteSubjects(engine)).toEqual(["core.user"]);
  });

  it.each([[""], ["a"], ["   b  "], [null], [42], [{ q: "abc" }], ["x".repeat(101)]])(
    "returns nothing for %j without counting it or querying",
    async (input) => {
      const { engine, searchTitles } = fakeEngine([model("core.user")]);
      const d = deps(engine);
      expect(await searchPalette(d, actor, input)).toEqual({ status: "ok", records: [] });
      expect(d.rateLimit).not.toHaveBeenCalled();
      expect(searchTitles).not.toHaveBeenCalled();
    },
  );

  it("is rate limited per person before any query", async () => {
    const { engine, searchTitles } = fakeEngine([model("core.user")]);
    const d = deps(engine, () => true, false);
    expect(await searchPalette(d, actor, "Lucía")).toEqual({ status: "limited" });
    expect(d.rateLimit).toHaveBeenCalledWith(
      `palette:search:human:${actor.userId}`,
      paletteSearchLimit.max,
      paletteSearchLimit.windowSeconds,
    );
    expect(paletteSearchBucket({ ...actor, kind: "agent", keyId: "k" } as Actor)).toBe(
      `palette:search:agent:${actor.userId}`,
    );
    expect(searchTitles).not.toHaveBeenCalled();
  });

  it("skips models the person may not read and models of disabled modules", async () => {
    const { engine, searchTitles } = fakeEngine(
      [model("core.user"), model("crm.contact"), model("sales.order")],
      { off: ["sales.order"] },
    );
    const d = deps(engine, (subject) => subject !== "core.user");
    const result = await searchPalette(d, actor, "  Ana  ");
    expect(searchTitles.mock.calls.map((call) => call[1])).toEqual(["crm.contact"]);
    expect(searchTitles).toHaveBeenCalledWith(
      actor,
      "crm.contact",
      "Ana",
      PALETTE_RESULTS_PER_MODEL,
    );
    expect(result).toEqual({
      status: "ok",
      records: Array.from({ length: PALETTE_RESULTS_PER_MODEL }, (_, i) => ({
        subject: "crm.contact",
        id: `crm.contact-${i}`,
        title: `T${i}`,
        model: "L:crm.contact.singular",
        href: `/crm/contact/crm.contact-${i}`,
      })),
    });
    // The disabled module's model is never even checked.
    expect(d.can).not.toHaveBeenCalledWith(actor, "sales.order", "read");
  });

  it("returns at most the total maximum, and a failing model hides nothing else", async () => {
    const subjects = ["a.one", "a.two", "a.three", "a.four", "a.five", "a.six"];
    const { engine, searchTitles } = fakeEngine(
      subjects.map((subject) => model(subject)),
      {
        fail: ["a.two"],
      },
    );
    const result = await searchPalette(deps(engine), actor, "abc");
    if (result.status !== "ok") throw new Error("expected results");
    expect(result.records).toHaveLength(PALETTE_RESULTS_MAX);
    expect(result.records.some((record) => record.subject === "a.two")).toBe(false);
    expect(result.records.at(-1)?.subject).toBe("a.five");
    // Once the total is reached no further model is queried.
    expect(searchTitles.mock.calls.map((call) => call[1])).not.toContain("a.six");
  });
});
