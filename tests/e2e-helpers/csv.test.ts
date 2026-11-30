// The e2e helpers' CSV parser (carried over from 2.5: no more split(",")): it must read what the
// CSV export writes, quoted commas, quotes and line breaks included.
import { describe, expect, it } from "vitest";

import { CSV_BOM, csvLine } from "@/core/fields/csv";
import { csvRows, parseCsv } from "@/e2e/helpers/csv";

describe("parseCsv", () => {
  it("reads plain, quoted, empty and multi-line fields", () => {
    const text =
      '\uFEFFname,note,empty\r\n"Pérez, Ana","dijo ""hola""",\r\nBruno,"dos\r\nlíneas",x\r\n';
    expect(parseCsv(text)).toEqual([
      ["name", "note", "empty"],
      ["Pérez, Ana", 'dijo "hola"', ""],
      ["Bruno", "dos\r\nlíneas", "x"],
    ]);
  });

  it("accepts LF line ends and a last line without one", () => {
    expect(parseCsv("a,b\nc,d")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(parseCsv("")).toEqual([]);
  });

  it("refuses an unterminated quote", () => {
    expect(() => parseCsv('a,"b\r\n')).toThrow(/unterminated/);
  });

  it("reads back what the export escapes", () => {
    const values = ["=SUM(A1)", "a,b", 'c"d', "e\nf", "plain"];
    const [parsed] = parseCsv(CSV_BOM + csvLine(values));
    // A line break inside a value is written as ", " (one record per line, user testing J05).
    expect(parsed?.slice(1)).toEqual(["a,b", 'c"d', "e, f", "plain"]);
    // Formula injection protection keeps the text, prefixed (14.2).
    expect(parsed?.[0]).toBe("'=SUM(A1)");
  });

  it("maps records by header", () => {
    expect(csvRows('Nombre,Talla\r\n"Ana, la primera",M\r\n')).toEqual({
      header: ["Nombre", "Talla"],
      rows: [{ Nombre: "Ana, la primera", Talla: "M" }],
    });
  });
});

describe("parseCsv with the Spanish separator", () => {
  it("reads semicolon-separated files and keeps decimal commas inside a field", () => {
    const text = `${CSV_BOM}Nombre;Total\r\n"Ana; la primera";217,50\r\n`;
    expect(parseCsv(text)).toEqual([
      ["Nombre", "Total"],
      ["Ana; la primera", "217,50"],
    ]);
  });
});
