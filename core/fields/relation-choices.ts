// What a relation picker offers (user testing C08, C12): its options narrowed to the record chosen
// in a sibling field, and matched by what was typed without accents or case, word by word. Plain functions,
// shared by the browser's picker and its tests.

export interface RelationChoice {
  readonly value: string;
  readonly label: string;
  readonly group?: string;
}

/** Text without accents and case: "Benimaclet" is found by "benimaclet", "Racó" by "raco". */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Most words a search matches one by one; the rest of a long paste is ignored. */
export const SEARCH_WORDS_MAX = 8;

/**
 * The words of a search, spaces collapsed (round 2, P01): "martillo  carpintero " gives
 * ["martillo", "carpintero"]. Every word must be found, in any order.
 */
export function searchWords(text: string): string[] {
  return text.trim().split(/\s+/u).filter(Boolean).slice(0, SEARCH_WORDS_MAX);
}

/** Every word of `query` is in `text`, in any order, accents and case aside. */
export function matchesWords(text: string, query: string): boolean {
  const folded = foldText(text);
  return searchWords(foldText(query)).every((word) => folded.includes(word));
}

/** The options to offer: narrowed to the sibling's record, the chosen one always kept. */
export function relationChoices(
  options: readonly RelationChoice[],
  narrow: string | null,
  selected: string | null,
): RelationChoice[] {
  if (narrow === null) return [...options];
  return options.filter((option) => option.group === narrow || option.value === selected);
}
