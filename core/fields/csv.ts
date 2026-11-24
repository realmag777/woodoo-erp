// CSV cells (DIRECTRICES 5.4, 14.2). Text that a spreadsheet would read as a formula — starting
// with = + - @, a tab or a carriage return — gets a leading apostrophe; every cell with a comma,
// quote or line break is quoted with inner quotes doubled. Numbers we serialise ourselves (e.g.
// "-12.50") are not text and are not prefixed.

const formulaStart = /^[=+\-@\t\r]/;

/** Neutralises a text value that a spreadsheet would run as a formula. */
export function escapeFormula(text: string): string {
  return formulaStart.test(text) ? `'${text}` : text;
}

/** One CSV cell: quoted when needed (RFC 4180). */
export function csvCell(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** One CSV line (CRLF, RFC 4180) from cells; `textual[i]` marks cells holding user text. */
export function csvLine(cells: readonly string[], textual?: readonly boolean[]): string {
  return (
    cells
      .map((cell, index) =>
        csvCell(textual === undefined || textual[index] ? escapeFormula(cell) : cell),
      )
      .join(",") + "\r\n"
  );
}

/** Byte order mark, so spreadsheet programs read the file as UTF-8. */
export const CSV_BOM = "\uFEFF";
