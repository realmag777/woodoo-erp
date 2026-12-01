// What a relation picker offers (user testing C08, C12): its options narrowed to the record chosen
// in a sibling field, and matched by what was typed without accents or case. Plain functions,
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

/** The options to offer: narrowed to the sibling's record, the chosen one always kept. */
export function relationChoices(
  options: readonly RelationChoice[],
  narrow: string | null,
  selected: string | null,
): RelationChoice[] {
  if (narrow === null) return [...options];
  return options.filter((option) => option.group === narrow || option.value === selected);
}
