// A CSV parser for e2e checks of the exports (RFC 4180, the format core/fields/csv.ts writes):
// fields separated by commas — or by semicolons, as the Spanish UI writes them: the separator is
// the one the header line uses —, records by CRLF (or LF), fields in double quotes may hold the
// separator, line breaks and doubled quotes. A leading UTF-8 BOM is skipped.

/** The separator of a CSV: `;` when its first line has one outside quotes, else `,`. */
export function csvSeparator(text: string): "," | ";" {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  return firstLine.replace(/"[^"]*"/g, "").includes(";") ? ";" : ",";
}

export function parseCsv(text: string, separator: "," | ";" = csvSeparator(text)): string[][] {
  const input = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let index = 0;

  const endField = () => {
    record.push(field);
    field = "";
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
  };

  while (index < input.length) {
    const char = input[index] as string;
    if (quoted) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        quoted = false;
      } else {
        field += char;
      }
      index++;
      continue;
    }
    if (char === '"' && field === "") quoted = true;
    else if (char === separator) endField();
    else if (char === "\r" && input[index + 1] === "\n") {
      endRecord();
      index++;
    } else if (char === "\n") endRecord();
    else field += char;
    index++;
  }
  if (quoted) throw new Error("CSV: unterminated quoted field");
  // A final line break ends the last record; anything after it is another one.
  if (field !== "" || record.length > 0) endRecord();
  return records;
}

/** The records of a CSV as objects keyed by the header row. */
export function csvRows(text: string): { header: string[]; rows: Record<string, string>[] } {
  const [header = [], ...lines] = parseCsv(text);
  return {
    header,
    rows: lines.map((line) => Object.fromEntries(header.map((name, i) => [name, line[i] ?? ""]))),
  };
}
