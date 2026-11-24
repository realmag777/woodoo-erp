// Spanish tax identification numbers (NIF of people, NIE of foreigners, CIF of companies): format
// and check character. A demo validator for typing mistakes, not a check against the tax office
// (DIRECTRICES 9.4). Plain module: runs on the server and in the browser (form fields on blur).

/** The check letters of a NIF / NIE, indexed by the number modulo 23. */
const NIF_LETTERS = "TRWAGMYFPDXBNJZSQVHLCKE";
/** CIF check letters, indexed by the check digit. */
const CIF_LETTERS = "JABCDEFGHI";
/** CIF organisation letters whose check character is a letter / a digit; the rest take either. */
const CIF_LETTER_CHECK = new Set(["N", "P", "Q", "R", "S", "W"]);
const CIF_DIGIT_CHECK = new Set(["A", "B", "E", "H"]);

export type TaxIdKind = "nif" | "nie" | "cif";

/** Upper case, without spaces, dots and dashes: "b-46.000.006" → "B46000006". */
export function normalizeTaxId(value: string): string {
  return value.replace(/[\s.-]/g, "").toUpperCase();
}

function nifLetter(digits: string): string {
  return NIF_LETTERS[Number(digits) % 23] as string;
}

function cifCheckDigit(digits: string): number {
  let sum = 0;
  for (let index = 0; index < digits.length; index++) {
    const digit = Number(digits[index]);
    if (index % 2 === 1) {
      sum += digit;
    } else {
      const doubled = digit * 2;
      sum += Math.floor(doubled / 10) + (doubled % 10);
    }
  }
  return (10 - (sum % 10)) % 10;
}

/** The kind of a valid (normalised) number, or null when its format or check is wrong. */
export function taxIdKind(value: string): TaxIdKind | null {
  const id = normalizeTaxId(value);
  let match = /^(\d{8})([A-Z])$/.exec(id);
  if (match) return nifLetter(match[1] as string) === match[2] ? "nif" : null;

  match = /^([XYZ])(\d{7})([A-Z])$/.exec(id);
  if (match) {
    const number = `${"XYZ".indexOf(match[1] as string)}${match[2]}`;
    return nifLetter(number) === match[3] ? "nie" : null;
  }

  // K, L, M: NIF of people without a DNI, with the NIF letter over the seven digits.
  match = /^([KLM])(\d{7})([A-Z])$/.exec(id);
  if (match) return nifLetter(match[2] as string) === match[3] ? "nif" : null;

  match = /^([ABCDEFGHJNPQRSUVW])(\d{7})([0-9A-J])$/.exec(id);
  if (match) {
    const [, organisation, digits, check] = match as unknown as [string, string, string, string];
    const digit = cifCheckDigit(digits);
    const asDigit = check === String(digit);
    const asLetter = check === CIF_LETTERS[digit];
    if (CIF_LETTER_CHECK.has(organisation)) return asLetter ? "cif" : null;
    if (CIF_DIGIT_CHECK.has(organisation)) return asDigit ? "cif" : null;
    return asDigit || asLetter ? "cif" : null;
  }
  return null;
}

export function isSpanishTaxId(value: string): boolean {
  return taxIdKind(value) !== null;
}
