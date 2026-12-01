// CSV cells (DIRECTRICES 5.4, 14.2). Text that a spreadsheet would read as a formula — starting
// with = + - @, a tab or a carriage return — gets a leading apostrophe; every cell with the
// separator, a quote or a line break is quoted with inner quotes doubled. Numbers we serialise
// ourselves (e.g. "-12.50") are not text and are not prefixed.
//
// The file follows the spreadsheet conventions of the person's language (user testing J05):
// where the decimal mark is a comma (Spanish), cells are separated by `;` and numbers use the
// decimal comma, as Excel expects on a double click; otherwise `,` and the dot. A line break
// inside a cell (an address) becomes ", ", so every record is one line in any tool.
import { intlLocales, isLocale } from "../i18n/config";

const formulaStart = /^[=+\-@\t\r]/;

/** How numbers, times and cells are written: from the person's language and time zone. */
export interface CsvFormat {
  readonly separator: "," | ";";
  readonly decimal: "." | ",";
  /** Times are written as local wall time in this zone ("2026-11-30 19:55:34"). */
  readonly timeZone: string;
}

/** Comma-separated, decimal dot, UTC: the format when no language is known. */
export const defaultCsvFormat: CsvFormat = { separator: ",", decimal: ".", timeZone: "UTC" };

/** The CSV format of a language: `;` and the decimal comma where that is the decimal mark. */
export function csvFormatOf(locale: string, timeZone: string): CsvFormat {
  const tag = isLocale(locale) ? intlLocales[locale] : locale;
  const mark = new Intl.NumberFormat(tag).formatToParts(1.5).find((p) => p.type === "decimal");
  return mark?.value === ","
    ? { separator: ";", decimal: ",", timeZone }
    : { separator: ",", decimal: ".", timeZone };
}

/** Neutralises a text value that a spreadsheet would run as a formula. */
export function escapeFormula(text: string): string {
  return formulaStart.test(text) ? `'${text}` : text;
}

/**
 * A text cell: neutralised against formulas; a code of digits with a leading zero (a postcode
 * "03114") written as ="03114" so a spreadsheet keeps it as text (round 2 J05). The formula is
 * ours, made only of digits: nothing from the value can run.
 */
export function textCell(text: string): string {
  return /^0\d+$/.test(text) ? `="${text}"` : escapeFormula(text);
}

/** Line breaks inside a value joined with ", " (an address on one line). */
export function oneLine(text: string): string {
  return text.replace(/^[\r\n]+|[\r\n]+$/g, "").replace(/[ \t]*[\r\n]+[ \t]*/g, ", ");
}

/** One CSV cell: quoted when needed (RFC 4180). */
export function csvCell(text: string, separator: CsvFormat["separator"] = ","): string {
  const needsQuotes = text.includes(separator) || /["\r\n]/.test(text);
  return needsQuotes ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * One CSV line (CRLF, RFC 4180) from cells; `textual[i]` marks cells holding user text (escaped
 * against formulas). Line breaks inside cells are joined first.
 */
export function csvLine(
  cells: readonly string[],
  textual?: readonly boolean[],
  format: Pick<CsvFormat, "separator"> = defaultCsvFormat,
): string {
  return (
    cells
      .map((cell, index) => {
        const flat = oneLine(cell);
        const safe = textual === undefined || textual[index] ? textCell(flat) : flat;
        return csvCell(safe, format.separator);
      })
      .join(format.separator) + "\r\n"
  );
}

/** A number we wrote with a dot ("-12.50"), with the format's decimal mark. */
export function csvNumber(text: string, format: Pick<CsvFormat, "decimal">): string {
  return format.decimal === "," ? text.replace(".", ",") : text;
}

/** An instant as local wall time in the format's zone, sortable: "2026-11-30 19:55:34". */
export function csvDateTime(value: string | Date, format: Pick<CsvFormat, "timeZone">): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: format.timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

/**
 * The file name of an export in the person's language ("facturas-2026-12-01.csv", round 2 L12):
 * the name without accents, in lower case, words joined by "-"; `fallback` when nothing is left.
 */
export function csvFileName(name: string, fallback: string, date = new Date()): string {
  const slug = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || fallback}-${date.toISOString().slice(0, 10)}.csv`;
}

/** Byte order mark, so spreadsheet programs read the file as UTF-8. */
export const CSV_BOM = "﻿";
