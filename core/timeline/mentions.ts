// @mentions in a note's text (DIRECTRICES 12.2; docs/design.md 11.3): typing "@" opens the people
// picker; picking someone inserts "@Name " into the text. On save, a mention is a picked person
// whose "@Name" is still in the text — text that merely looks like a mention, or a person the
// author did not pick, is not one. The server then keeps only the people the author may mention.
import { MENTIONS_MAX, type MentionOption } from "./types";

/** Longest text after "@" still read as a name being typed. */
const QUERY_MAX = 40;

/** The "@…" being typed right before the caret: where it starts and what follows the "@". */
export interface ActiveMention {
  /** Index of the "@". */
  readonly start: number;
  readonly query: string;
}

const boundaryBefore = /[\s([{"'¿¡]/;

/**
 * The mention being typed at `caret`, or null. The "@" must start the text or follow a space or an
 * opening mark (so an e-mail address does not open the picker); the query is at most 40
 * characters, on one line, with single spaces between words (names have spaces). An "@" that
 * already starts a picked person's full name is done: typing on after it is the note, not a query.
 */
export function activeMention(
  text: string,
  caret: number,
  picked: readonly MentionOption[] = [],
): ActiveMention | null {
  const end = Math.max(0, Math.min(caret, text.length));
  const from = Math.max(0, end - QUERY_MAX - 1);
  const at = text.lastIndexOf("@", end - 1);
  if (at < from || at < 0) return null;
  const before = at === 0 ? "" : text.charAt(at - 1);
  if (before !== "" && !boundaryBefore.test(before)) return null;
  const query = text.slice(at + 1, end);
  if (/[\n\r\t@]/.test(query) || / {2}/.test(query) || query.startsWith(" ")) return null;
  // The caret is past a picked person's full name at this "@": the mention is done.
  const done = picked.some(
    (person) =>
      end >= at + 1 + person.name.length && mentionPositions(text, person.name).includes(at),
  );
  if (done) return null;
  return { start: at, query };
}

/** The text with the typed "@query" replaced by "@Name " and the caret after it. */
export function insertMention(
  text: string,
  mention: ActiveMention,
  caret: number,
  name: string,
): { readonly text: string; readonly caret: number } {
  const end = Math.max(mention.start, Math.min(caret, text.length));
  const inserted = `@${name} `;
  const rest = text.slice(end).replace(/^ /, "");
  return {
    text: `${text.slice(0, mention.start)}${inserted}${rest}`,
    caret: mention.start + inserted.length,
  };
}

const boundaryAfter = /^(?:$|[\s.,;:!?)\]}"'…-])/;

/** Index of each "@name" in `body` followed by a word boundary. */
export function mentionPositions(body: string, name: string): number[] {
  const needle = `@${name}`;
  const positions: number[] = [];
  if (name.trim() === "") return positions;
  let index = body.indexOf(needle);
  while (index >= 0) {
    const before = index === 0 ? "" : body.charAt(index - 1);
    const after = body.slice(index + needle.length, index + needle.length + 1);
    if ((before === "" || boundaryBefore.test(before)) && boundaryAfter.test(after)) {
      positions.push(index);
    }
    index = body.indexOf(needle, index + 1);
  }
  return positions;
}

/**
 * The ids of the picked people whose "@Name" is in the text, in order of first appearance,
 * without duplicates, at most MENTIONS_MAX. Picked people whose text was removed are dropped.
 */
export function resolveMentions(body: string, picked: readonly MentionOption[]): string[] {
  const found = new Map<string, number>();
  for (const person of picked) {
    const [first] = mentionPositions(body, person.name);
    if (first === undefined) continue;
    const known = found.get(person.id);
    if (known === undefined || first < known) found.set(person.id, first);
  }
  return [...found.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([id]) => id)
    .slice(0, MENTIONS_MAX);
}
