// Pure logic of the timeline (DIRECTRICES 8.1, 12, 14.2): merge and pagination across sources,
// cursors, the mention parser, the linkifier (safe links only, never HTML), relative time, the
// check of module entries and the words of a note change.
import { describe, expect, it } from "vitest";

import {
  auditKey,
  compareDesc,
  decodeCursor,
  encodeCursor,
  isAfterCursor,
  mergePage,
  normalizeAt,
} from "./cursor";
import { describeNoteChanges } from "./describe-note";
import { noteSegments, safeHref, withoutBidiControls } from "./linkify";
import { activeMention, insertMention, mentionPositions, resolveMentions } from "./mentions";
import { createHooks, createMemoryOutbox } from "../hooks";

import { checkModuleEntries, ownedEntries } from "./module-entries";
import { refreshDelay, relativeTime } from "./relative-time";
import { MENTIONS_MAX } from "./types";

const at = (second: number, micro = 0) =>
  `2026-11-25T10:00:${String(second).padStart(2, "0")}.${String(micro).padStart(6, "0")}Z`;

describe("timeline cursor and merge", () => {
  it("normalises instants to sortable UTC text with microseconds", () => {
    expect(normalizeAt("2026-11-25T10:00:00Z")).toBe("2026-11-25T10:00:00.000000Z");
    expect(normalizeAt("2026-11-25T10:00:00.123Z")).toBe("2026-11-25T10:00:00.123000Z");
    expect(normalizeAt("2026-11-25T10:00:00.1234567Z")).toBe("2026-11-25T10:00:00.123456Z");
    expect(normalizeAt("2026-11-25T11:00:00.5+01:00")).toBe("2026-11-25T10:00:00.500000Z");
    expect(normalizeAt("2026-11-25T11:00:00+0100")).toBe("2026-11-25T10:00:00.000000Z");
    expect(normalizeAt("2026-13-45T10:00:00Z")).toBeNull();
    expect(normalizeAt("yesterday")).toBeNull();
  });

  it("pads audit keys so they sort like the ids", () => {
    expect(auditKey(9) < auditKey(10)).toBe(true);
    expect(auditKey("123")).toBe(`a:${"123".padStart(19, "0")}`);
  });

  it("orders newest first, then by key", () => {
    const items = [
      { at: at(1), key: "a:1" },
      { at: at(3), key: "n:x" },
      { at: at(3), key: "a:9" },
      { at: at(2), key: "m:z" },
    ];
    expect([...items].sort(compareDesc).map((item) => item.key)).toEqual([
      "n:x",
      "a:9",
      "m:z",
      "a:1",
    ]);
    expect(compareDesc(items[0] as never, items[0] as never)).toBe(0);
  });

  it("encodes and decodes cursors, refusing anything else", () => {
    const cursor = { at: at(5, 42), key: auditKey(7) };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
    for (const bad of [
      null,
      42,
      "",
      "no-separator",
      `${at(5)}~x:1`,
      `2026-11-25~a:1`,
      `${at(5)}~a:1'; drop table x;--`,
      "x".repeat(300),
    ]) {
      expect(decodeCursor(bad)).toBeNull();
    }
  });

  it("merges sources into pages without gaps or repeats", () => {
    const audit = [5, 3, 1].map((s) => ({ at: at(s), key: auditKey(s), source: "a" }));
    const notes = [4, 3].map((s) => ({ at: at(s), key: `n:${s}`, source: "n" }));
    const modules = [{ at: at(2), key: "m:mod.2", source: "m" }];
    const first = mergePage([audit, notes, modules], 3, null);
    expect(first.items.map((item) => item.key)).toEqual([auditKey(5), "n:4", "n:3"]);
    expect(first.next).not.toBeNull();
    const cursor = decodeCursor(first.next);
    // The next page: each source returns what is after the cursor (here: everything, filtered).
    const second = mergePage([audit, notes, modules], 3, cursor);
    expect(second.items.map((item) => item.key)).toEqual([auditKey(3), "m:mod.2", auditKey(1)]);
    expect(second.next).toBeNull();
    expect(isAfterCursor({ at: at(9), key: "a:1" }, cursor)).toBe(false);
    expect(isAfterCursor({ at: at(0), key: "a:1" }, null)).toBe(true);
  });

  it("returns an empty last page", () => {
    expect(mergePage([[], []], 30, null)).toEqual({ items: [], next: null });
  });
});

describe("mentions", () => {
  it("finds the mention being typed before the caret", () => {
    expect(activeMention("Hola @Jav", 9)).toEqual({ start: 5, query: "Jav" });
    expect(activeMention("@", 1)).toEqual({ start: 0, query: "" });
    expect(activeMention("(@ana", 5)).toEqual({ start: 1, query: "ana" });
    expect(activeMention("Hola @Javier Mo", 15)).toEqual({ start: 5, query: "Javier Mo" });
    // E-mail addresses, two spaces, new lines, a leading space: no picker.
    expect(activeMention("ana@woodoo.test", 15)).toBeNull();
    expect(activeMention("@Javier  Mo", 11)).toBeNull();
    expect(activeMention("@Jav\nier", 8)).toBeNull();
    expect(activeMention("@ Jav", 5)).toBeNull();
    expect(activeMention("sin arroba", 10)).toBeNull();
    expect(activeMention(`@${"x".repeat(50)}`, 51)).toBeNull();
  });

  it("inserts the picked name and moves the caret after it", () => {
    const text = "Hola @Jav, mira esto";
    const mention = activeMention(text, 9);
    expect(mention).not.toBeNull();
    const next = insertMention(text, mention as never, 9, "Javier Moreno");
    expect(next.text).toBe("Hola @Javier Moreno , mira esto");
    expect(next.caret).toBe("Hola @Javier Moreno ".length);
    const end = insertMention("@Ja", { start: 0, query: "Ja" }, 3, "Javier");
    expect(end).toEqual({ text: "@Javier ", caret: 8 });
  });

  it("closes after a pick, also while typing on, until a new @", () => {
    const javier = { id: "11111111-1111-4111-8111-111111111111", name: "Javier Moreno" };
    const typed = "Hola @Jav";
    const next = insertMention(typed, activeMention(typed, 9) as never, 9, javier.name);
    expect(activeMention(next.text, next.caret, [javier])).toBeNull();
    const more = `${next.text}revisa esto`;
    expect(activeMention(more, more.length, [javier])).toBeNull();
    // Without the pick the same text still reads as a query.
    expect(activeMention(next.text, next.caret, [])).toEqual({ start: 5, query: "Javier Moreno " });
    // Inside the name (the person goes back to change it): open again.
    expect(activeMention(next.text, 9, [javier])).toEqual({ start: 5, query: "Jav" });
    // A new "@" opens it again.
    const again = `${more} @Lu`;
    expect(activeMention(again, again.length, [javier])).toEqual({
      start: again.length - 3,
      query: "Lu",
    });
  });

  it("finds mentions only at word boundaries", () => {
    expect(mentionPositions("@Ana y @Ana. y x@Ana y @Anabel", "Ana")).toEqual([0, 7]);
    expect(mentionPositions("nada", " ")).toEqual([]);
  });

  it("resolves picked people still named in the text, in order, once", () => {
    const javier = { id: "11111111-1111-4111-8111-111111111111", name: "Javier Moreno" };
    const ana = { id: "22222222-2222-4222-8222-222222222222", name: "Ana" };
    const gone = { id: "33333333-3333-4333-8333-333333333333", name: "Pablo" };
    const body = "@Ana revisa esto con @Javier Moreno y otra vez @Ana";
    expect(resolveMentions(body, [javier, ana, gone, ana])).toEqual([ana.id, javier.id]);
    // Text that merely looks like a mention is not one: nobody was picked.
    expect(resolveMentions("Hola @Javier Moreno", [])).toEqual([]);
  });

  it("keeps at most the maximum number of mentions", () => {
    const people = Array.from({ length: MENTIONS_MAX + 5 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      name: `P${index}`,
    }));
    const body = people.map((person) => `@${person.name}`).join(" ");
    expect(resolveMentions(body, people)).toHaveLength(MENTIONS_MAX);
  });
});

describe("linkify", () => {
  it("accepts only http and https links without credentials", () => {
    expect(safeHref("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeHref("http://example.com")).toBe("http://example.com/");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,x")).toBeNull();
    // An address that carries a user name and a password (built here, not written out).
    const withCredentials = new URL("https://example.com/");
    withCredentials.username = "alguien";
    withCredentials.password = "x";
    expect(safeHref(withCredentials.href)).toBeNull();
    expect(safeHref("not a url")).toBeNull();
    expect(safeHref(`https://example.com/${"a".repeat(3000)}`)).toBeNull();
  });

  it("removes bidi controls, so a link after an override reads as its target", () => {
    const body = "Pago:\u202E https://evil.example/moc.knabruoy//:sptth";
    const segments = noteSegments(body, []);
    expect(segments).toEqual([
      { kind: "text", text: "Pago: " },
      {
        kind: "link",
        text: "https://evil.example/moc.knabruoy//:sptth",
        href: "https://evil.example/moc.knabruoy//:sptth",
      },
    ]);
    const all = "\u200E\u200F\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069";
    expect(withoutBidiControls(`a${all}b`)).toBe("ab");
    expect(segments.map((segment) => segment.text).join("")).not.toMatch(
      /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/,
    );
  });

  it("makes no link whose text could show something other than its target", () => {
    // A Cyrillic "а" in the host: it would read example.com but lead to xn--exmple-4nf.com.
    const lookalike = "https://ex\u0430mple.com/login";
    // A right-to-left override reverses what follows it on screen.
    const reversed = "https://example.com/\u202Egnp.exe";
    // A zero-width space hides itself before "javascript:".
    const hidden = "https://example.com/\u200Bjavascript:alert(1)";
    for (const raw of [lookalike, reversed, hidden]) expect(safeHref(raw)).toBeNull();
    for (const raw of [lookalike, hidden]) {
      const segments = noteSegments(`mira ${raw} ya`, []);
      expect(segments.some((segment) => segment.kind === "link")).toBe(false);
      expect(segments.map((segment) => segment.text).join("")).toBe(`mira ${raw} ya`);
    }
    // The override is removed from the note: what remains is an ordinary link, read as it is.
    const unreversed = noteSegments(`mira ${reversed} ya`, []);
    expect(unreversed[1]).toEqual({
      kind: "link",
      text: "https://example.com/gnp.exe",
      href: "https://example.com/gnp.exe",
    });
    // Plain ASCII links stay links, shown exactly as their target.
    const [, link] = noteSegments("ver https://example.com/a?b=1", []);
    expect(link).toEqual({
      kind: "link",
      text: "https://example.com/a?b=1",
      href: "https://example.com/a?b=1",
    });
  });

  it("keeps markup as text and links only http(s)", () => {
    const body = "<script>alert(1)</script> **x** https://example.com javascript:alert(1)";
    const segments = noteSegments(body, []);
    expect(segments).toEqual([
      { kind: "text", text: "<script>alert(1)</script> **x** " },
      { kind: "link", text: "https://example.com", href: "https://example.com/" },
      { kind: "text", text: " javascript:alert(1)" },
    ]);
  });

  it("leaves sentence punctuation out of links but keeps balanced brackets", () => {
    expect(noteSegments("Mira https://example.com/a.", [])).toEqual([
      { kind: "text", text: "Mira " },
      { kind: "link", text: "https://example.com/a", href: "https://example.com/a" },
      { kind: "text", text: "." },
    ]);
    const wiki = noteSegments("(https://en.example.org/wiki/A_(b))", []);
    expect(wiki[1]).toEqual({
      kind: "link",
      text: "https://en.example.org/wiki/A_(b)",
      href: "https://en.example.org/wiki/A_(b)",
    });
  });

  it("marks mentions, the longer name first", () => {
    const ana = { id: "a", name: "Ana" };
    const anaMaria = { id: "b", name: "Ana María" };
    expect(noteSegments("@Ana María y @Ana: hola", [ana, anaMaria])).toEqual([
      { kind: "mention", text: "@Ana María", userId: "b" },
      { kind: "text", text: " y " },
      { kind: "mention", text: "@Ana", userId: "a" },
      { kind: "text", text: ": hola" },
    ]);
  });
});

describe("relative time", () => {
  const now = new Date("2026-11-25T12:00:00Z");
  const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);

  it("says now, minutes, hours, days, then the date", () => {
    expect(relativeTime(ago(10), now, "en-GB")).toBe("now");
    expect(relativeTime(ago(5 * 60), now, "en-GB")).toBe("5 min ago");
    expect(relativeTime(ago(3 * 3600), now, "es-ES")).toBe("hace 3 h");
    expect(relativeTime(ago(26 * 3600), now, "es-ES")).toBe("ayer");
    expect(relativeTime(ago(3 * 86400), now, "en-GB")).toBe("3 days ago");
    expect(relativeTime(ago(30 * 86400), now, "en-GB", "Europe/Madrid")).toBe("26 Oct 2026");
    expect(relativeTime("not a date", now, "en-GB")).toBe("");
    expect(relativeTime(now.toISOString(), now, "es-ES")).toBe("ahora");
  });

  it("refreshes often for fresh entries and rarely for old ones", () => {
    expect(refreshDelay(ago(60), now)).toBe(30_000);
    expect(refreshDelay(ago(2 * 3600).toISOString(), now)).toBe(5 * 60_000);
    expect(refreshDelay(ago(3 * 86400), now)).toBe(60 * 60_000);
  });
});

describe("module entries", () => {
  const good = {
    id: "fixture_alpha.shipped-1",
    at: "2026-11-25T10:00:00Z",
    kind: "shipped",
    summaryKey: "fixture_alpha.timeline.shipped",
    summaryParams: { number: "A-1", count: 2 },
  };

  const alpha = (entry: unknown) => ({ owner: "fixture_alpha", entry });

  it("keeps well-formed entries of their owner, normalised and keyed", () => {
    const [entry] = checkModuleEntries([alpha(good)]);
    expect(entry).toMatchObject({
      owner: "fixture_alpha",
      key: "m:fixture_alpha.shipped-1",
      at: "2026-11-25T10:00:00.000000Z",
    });
  });

  it("drops malformed, foreign-key, bad-time and duplicate entries", () => {
    const entries = checkModuleEntries([
      alpha(good),
      alpha({ ...good }), // duplicate id
      alpha({ ...good, id: "fixture_beta.x", summaryKey: "fixture_alpha.timeline.shipped" }),
      alpha({ ...good, id: "fixture_alpha.u", summaryKey: "fixture_beta.timeline.note" }),
      alpha({ ...good, id: "fixture_alpha.y", at: "ayer" }),
      alpha({ ...good, id: "fixture_alpha.z", summaryKey: "<b>raw text</b>" }),
      alpha({ ...good, id: "fixture_alpha.w", extra: true }),
      alpha({ ...good, id: "fixture_alpha.v", summaryParams: { "bad key": "x" } }),
      alpha("not an entry"),
      alpha(null),
    ]);
    expect(entries.map((entry) => entry.id)).toEqual(["fixture_alpha.shipped-1"]);
    expect(checkModuleEntries([])).toEqual([]);
  });

  it("credits each entry to the module whose callback added it, not to its id", async () => {
    const hooks = createHooks({ outbox: createMemoryOutbox() });
    const target = { model: "crm.contact", recordId: "r1" };
    hooks.forOwner("fixture_alpha").addFilter("timeline.entries", (entries) => [...entries, good]);
    // fixture_beta passes an entry off as fixture_alpha's: it is still fixture_beta's, so dropped.
    hooks.forOwner("fixture_beta").addFilter("timeline.entries", (entries) => [
      ...entries,
      { ...good, id: "fixture_alpha.forged" },
      {
        id: "fixture_beta.own-1",
        at: "2026-11-25T11:00:00Z",
        kind: "note",
        summaryKey: "fixture_beta.timeline.note",
      },
    ]);
    // A callback that rebuilds the list: entries it did not add are no one's any more.
    hooks.forOwner("fixture_gamma").addFilter("timeline.entries", (entries) => entries);
    const owned = ownedEntries(await hooks.traceFilters("timeline.entries", [], target));
    expect(owned.map((item) => item.owner)).toEqual([
      "fixture_alpha",
      "fixture_beta",
      "fixture_beta",
    ]);
    expect(checkModuleEntries(owned).map((entry) => entry.id)).toEqual([
      "fixture_alpha.shipped-1",
      "fixture_beta.own-1",
    ]);
    // A module that pushes into the list it was given (and returns the same array) still gets
    // its own entries.
    const mutating = createHooks({ outbox: createMemoryOutbox() });
    mutating
      .forOwner("fixture_alpha")
      .addFilter("timeline.entries", (entries) => [...entries, good]);
    mutating.forOwner("fixture_beta").addFilter("timeline.entries", (entries) => {
      (entries as unknown[]).push({
        id: "fixture_beta.pushed-1",
        at: "2026-11-25T12:00:00Z",
        kind: "note",
        summaryKey: "fixture_beta.timeline.note",
      });
      return entries;
    });
    const pushed = ownedEntries(await mutating.traceFilters("timeline.entries", [], target));
    expect(pushed.map((item) => item.owner)).toEqual(["fixture_alpha", "fixture_beta"]);
    expect(checkModuleEntries(pushed).map((entry) => entry.id)).toEqual([
      "fixture_alpha.shipped-1",
      "fixture_beta.pushed-1",
    ]);
    // A value that is not a list gives nothing.
    expect(
      ownedEntries({ value: "x" as never, steps: [{ owner: "a", value: "x" as never }] }),
    ).toEqual([]);
    const rebuilt = ownedEntries({
      value: [{ ...good }],
      steps: [{ owner: "fixture_alpha", value: [good] }],
    });
    expect(rebuilt).toEqual([]);
  });
});

describe("note changes in words", () => {
  const context = {
    t: (key: string) => key,
    formatters: { dateTime: (value: string | Date) => `@${String(value)}` },
  };

  it("describes the text and the deletion, nothing else", () => {
    const rows = describeNoteChanges(
      [
        { field: "body", before: "antes", after: "x".repeat(300) },
        { field: "deleted_at", before: null, after: "2026-11-25T10:00:00Z" },
        { field: "mentions", before: [], after: ["id"] },
        { field: "record_id", before: "a", after: "b" },
      ],
      context,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ field: "timeline.note.text", before: "antes" });
    expect(rows[0]?.after).toHaveLength(200);
    expect(rows[1]).toEqual({
      field: "audit.deletedAt",
      before: "",
      after: "@2026-11-25T10:00:00Z",
    });
    expect(
      describeNoteChanges([{ field: "body", before: 1, after: null }], context)[0],
    ).toMatchObject({
      before: "",
      after: "",
    });
  });
});
