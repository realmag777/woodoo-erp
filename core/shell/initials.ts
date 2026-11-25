// The initials of the user menu's avatar (docs/design.md 11.1): the first letter of the first and
// last word of a display name ("Lucía Fernández" → "LF"), whole characters only — an accented
// letter or an emoji made of several code points stays one character. Plain module.

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function firstCharacter(word: string): string {
  return graphemes.segment(word)[Symbol.iterator]().next().value?.segment ?? "";
}

/** Up to two initials of `name`, upper case; "" for an empty name. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (first === undefined) return "";
  const last = words.length > 1 ? words.at(-1) : undefined;
  return [first, last]
    .filter((word): word is string => word !== undefined)
    .map(firstCharacter)
    .join("")
    .toLocaleUpperCase();
}
