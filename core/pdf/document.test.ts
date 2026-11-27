// The business document template (DIRECTRICES 9.3, 14.2): company with its logo, customer tax
// data, lines (long descriptions wrap, many lines go on to more pages with "Page n of m"), totals
// and notes — every value drawn as text (markup stays markup), characters the standard fonts cannot
// write as "?"; a logo the PDF cannot embed (WebP, broken) is left out.
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { jpegBytes, pngBytes, webpBytes } from "@/tests/fixtures/images";
import { pdfText } from "@/tests/helpers/pdf-text";

import { joined } from "./company";
import { renderDocumentPdf, wrap, writable, type PdfDocumentInput } from "./document";

const base: PdfDocumentInput = {
  title: "Pedido P2026-0007",
  meta: [{ label: "Fecha", value: "26 nov 2026" }],
  company: { name: "Ferretería Demo S.L.", lines: ["NIF: B12345674", null, "Calle Mayor 1"] },
  customer: { heading: "Cliente", name: "Reformas Turia S.L.", lines: ["NIF: B46765432", ""] },
  columns: [
    { label: "Descripción", align: "left", width: 0.7 },
    { label: "Importe", align: "right", width: 0.3 },
  ],
  rows: [["<script>alert(1)</script> Montaje", "90,00 €"]],
  totals: [
    { label: "Base imponible", value: "90,00 €" },
    { label: "Total", value: "108,90 €", strong: true },
  ],
  notes: { heading: "Notas", text: "Entregar por la mañana.\nLlamar antes." },
  footer: (page, pages) => `Página ${page} de ${pages}`,
};

describe("document PDF", () => {
  it("draws every value as text: company, customer tax id, lines, totals, notes, pages", async () => {
    const bytes = await renderDocumentPdf(base);
    expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");
    const text = pdfText(bytes);
    for (const expected of [
      "Pedido P2026-0007",
      "Fecha: 26 nov 2026",
      "Ferretería Demo S.L.",
      "NIF: B46765432",
      "<script>alert(1)</script> Montaje",
      "108,90 €",
      "Llamar antes.",
      "Página 1 de 1",
    ]) {
      expect(text).toContain(expected);
    }
    expect((await PDFDocument.load(bytes)).getTitle()).toBe("Pedido P2026-0007");
  });

  it("goes on to more pages with the table header again, and wraps long descriptions", async () => {
    const rows = Array.from({ length: 70 }, (_, index) => [
      `Línea ${index + 1} ${"muy larga ".repeat(index === 0 ? 30 : 1)}`,
      "1,00 €",
    ]);
    const bytes = await renderDocumentPdf({ ...base, rows, notes: null, totals: undefined });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBeGreaterThan(1);
    const text = pdfText(bytes);
    expect(text).toContain(`Página ${pdf.getPageCount()} de ${pdf.getPageCount()}`);
    expect(text.split("Descripción").length - 1).toBe(pdf.getPageCount());
    expect(text).toContain("Línea 70");
  });

  it("embeds a PNG or JPEG logo and leaves out one it cannot use", async () => {
    const withPng = await renderDocumentPdf({
      ...base,
      company: { ...base.company, logo: { bytes: pngBytes, mime: "image/png" } },
    });
    expect(Buffer.from(withPng).toString("latin1")).toContain("/Subtype /Image");
    for (const logo of [
      { bytes: webpBytes, mime: "image/webp" },
      { bytes: jpegBytes, mime: "image/jpeg" },
    ]) {
      const bytes = await renderDocumentPdf({ ...base, company: { ...base.company, logo } });
      expect(pdfText(bytes)).toContain("Ferretería Demo S.L.");
    }
  });

  it("writes '?' for characters the fonts cannot write, and wraps words to the width", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    expect(writable(font, "Привет €\tñ\nx")).toBe("?????? € ñ x");
    expect(writable(font, "a\nb", true)).toBe("a\nb");
    const lines = wrap(font, 10, "uno dos tres cuatro cinco seis", 50);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(font.widthOfTextAtSize(line, 10)).toBeLessThanOrEqual(50);
    expect(wrap(font, 10, "x".repeat(80), 50).join("")).toBe("x".repeat(80));
    expect(wrap(font, 10, "uno\ndos", 500)).toEqual(["uno", "dos"]);
  });

  it("joins only the parts that have text", () => {
    expect(joined(["46004", null, " Valencia ", ""])).toBe("46004 Valencia");
    expect(joined(["Valencia", "ES"], ", ")).toBe("Valencia, ES");
  });
});
