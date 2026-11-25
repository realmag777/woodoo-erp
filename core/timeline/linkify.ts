// A note's plain text as segments the browser renders as text (DIRECTRICES 14.2; docs/design.md
// 11.3): mentions of the note's people and http(s) addresses become marked pieces; everything
// else stays text — no HTML is ever produced or parsed, so "<script>" or "**x**" show as typed.
// Only http and https become links: "javascript:", "data:" and every other scheme stay text.
// The link text is the address exactly as typed, so a link is made only when that text is plain
// printable ASCII: a look-alike host (Cyrillic letters, punycode underneath), a right-to-left
// override or a zero-width character could make the text show something other than the target.
import { mentionPositions } from "./mentions";
import type { MentionOption, NoteSegment } from "./types";

const urlPattern = /\bhttps?:\/\/[^\s<>"'`]+/gi;
/** Punctuation that ends a sentence rather than the address. */
const trailing = /[.,;:!?'")\]}…]+$/;
const LINK_MAX = 2048;
/** Printable ASCII only: no non-ASCII letter, no bidi or zero-width control character. */
const plainAscii = /^[!-~]+$/;

/**
 * The address as a safe link target (http or https, plain ASCII as typed, no credentials), or
 * null: then it stays text.
 */
export function safeHref(raw: string): string | null {
  if (raw.length > LINK_MAX || !plainAscii.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  return url.href;
}

interface Match {
  readonly start: number;
  readonly end: number;
  readonly segment: NoteSegment;
}

function urlMatches(body: string): Match[] {
  const matches: Match[] = [];
  for (const found of body.matchAll(urlPattern)) {
    const start = found.index;
    let text = found[0];
    // A closing bracket belongs to the address when it opened inside it (wiki-style links).
    while (trailing.test(text)) {
      const cut = text.replace(trailing, "");
      const closing = text.slice(cut.length);
      if (
        closing.startsWith(")") &&
        (cut.match(/\(/g)?.length ?? 0) > (cut.match(/\)/g)?.length ?? 0)
      ) {
        text = `${cut})`;
        break;
      }
      text = cut;
    }
    const href = safeHref(text);
    if (href)
      matches.push({ start, end: start + text.length, segment: { kind: "link", text, href } });
  }
  return matches;
}

function mentionMatches(body: string, mentions: readonly MentionOption[]): Match[] {
  // Longer names first, so "@Ana María" wins over "@Ana" at the same place.
  const byLength = [...mentions].sort((a, b) => b.name.length - a.name.length);
  return byLength.flatMap((person) =>
    mentionPositions(body, person.name).map((start) => ({
      start,
      end: start + person.name.length + 1,
      segment: { kind: "mention", text: `@${person.name}`, userId: person.id } as const,
    })),
  );
}

/** The text split into text, link and mention segments, in order. */
/**
 * Bidirectional control characters (embeddings, overrides, isolates, marks): in a note they could
 * reverse how a following address reads ("Pago: <RLO> https://evil.example/…" showing a bank's
 * name). Notes are plain text, so they are removed before anything is shown.
 */
const bidiControls = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/** The text without bidirectional control characters. */
export function withoutBidiControls(text: string): string {
  return text.replace(bidiControls, "");
}

/**
 * The text split into text, link and mention segments, in order, bidirectional controls removed
 * (the browser also isolates each link from the surrounding direction, components/note-body.tsx).
 */
export function noteSegments(raw: string, mentions: readonly MentionOption[]): NoteSegment[] {
  const body = withoutBidiControls(raw);
  const candidates = [...mentionMatches(body, mentions), ...urlMatches(body)].sort(
    (a, b) => a.start - b.start || b.end - a.end,
  );
  const segments: NoteSegment[] = [];
  let position = 0;
  for (const match of candidates) {
    if (match.start < position) continue; // overlaps an earlier piece
    if (match.start > position)
      segments.push({ kind: "text", text: body.slice(position, match.start) });
    segments.push(match.segment);
    position = match.end;
  }
  if (position < body.length) segments.push({ kind: "text", text: body.slice(position) });
  return segments;
}
