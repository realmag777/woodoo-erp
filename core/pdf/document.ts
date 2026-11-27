// The one PDF template of business documents (DIRECTRICES 9.3, 9.4, 14.2; brief 05: quotation and
// order, delivery note, and the invoice of stage 6): the company (logo, name, tax id, address),
// the title and its facts, the customer's tax data, a table of lines, totals and notes, with
// "Page n of m" on every page. Rendered on the server with pdf-lib (pure JavaScript, no browser, no
// runtime style or script: docs/design.md 4.1). Every value is drawn as text with the standard
// Helvetica fonts — never interpreted — and a character those fonts cannot write is drawn as "?".
// The caller passes the texts already translated and formatted (DIRECTRICES 4.1, 4.4); nothing here
// claims compliance with any tax regulation (9.4).
import "server-only";

import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";

export interface PdfParty {
  /** E.g. "Cliente". */
  readonly heading?: string;
  readonly name: string;
  /** Tax id line, address lines… (empty ones are left out). */
  readonly lines: readonly (string | null | undefined)[];
}

export interface PdfColumn {
  readonly label: string;
  readonly align: "left" | "right";
  /** Share of the table's width (the shares add up to 1). */
  readonly width: number;
}

export interface PdfDocumentInput {
  /** E.g. "Pedido P2026-0003". */
  readonly title: string;
  /** Facts next to the title (date, valid until, order…). */
  readonly meta: readonly { readonly label: string; readonly value: string }[];
  readonly company: PdfParty & {
    readonly logo?: { readonly bytes: Uint8Array; readonly mime: string } | null;
  };
  readonly customer: PdfParty;
  readonly columns: readonly PdfColumn[];
  /** One text per column; the first column wraps. */
  readonly rows: readonly (readonly string[])[];
  readonly totals?: readonly {
    readonly label: string;
    readonly value: string;
    readonly strong?: boolean;
  }[];
  readonly notes?: { readonly heading: string; readonly text: string } | null;
  /** The footer of each page, e.g. "Página 1 de 2". */
  readonly footer: (page: number, pages: number) => string;
}

const PAGE: [number, number] = [595.28, 841.89]; // A4 in points
const MARGIN = 48;
const WIDTH = PAGE[0] - MARGIN * 2;
const TEXT = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.4, 0.4, 0.45);
const RULE = rgb(0.8, 0.8, 0.82);
const SIZE = 9.5;
const LEADING = 13;

interface Fonts {
  readonly regular: PDFFont;
  readonly bold: PDFFont;
}

/** `text` with every character the font cannot write replaced by "?", on one line. */
export function writable(font: PDFFont, text: string, keepNewlines = false): string {
  let out = "";
  for (const char of text.normalize("NFC")) {
    if (char === "\n" && keepNewlines) {
      out += char;
      continue;
    }
    if (char === "\n" || char === "\r" || char === "\t") {
      out += " ";
      continue;
    }
    try {
      font.encodeText(char);
      out += char;
    } catch {
      out += "?";
    }
  }
  return out;
}

/** Lines of `text` that fit `width` (words kept whole when they fit, else cut). */
export function wrap(font: PDFFont, size: number, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of writable(font, text, true).split("\n")) {
    let line = "";
    for (const word of paragraph.split(/ +/)) {
      const candidate = line === "" ? word : `${line} ${word}`;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        line = candidate;
        continue;
      }
      if (line !== "") lines.push(line);
      // A word wider than the column is cut where it no longer fits.
      let rest = word;
      while (font.widthOfTextAtSize(rest, size) > width && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut--;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

async function embedLogo(
  pdf: PDFDocument,
  logo: PdfDocumentInput["company"]["logo"],
): Promise<PDFImage | null> {
  if (!logo) return null;
  try {
    if (logo.mime === "image/png") return await pdf.embedPng(logo.bytes);
    if (logo.mime === "image/jpeg") return await pdf.embedJpg(logo.bytes);
  } catch {
    // A logo the library cannot read is left out rather than failing the document.
  }
  // WebP is not embeddable in a PDF: no logo.
  return null;
}

/** Renders a business document; returns the PDF's bytes. */
export async function renderDocumentPdf(input: PdfDocumentInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(input.title);
  pdf.setCreator("WooDoo");
  pdf.setProducer("WooDoo");
  const fonts: Fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  };
  const logo = await embedLogo(pdf, input.company.logo);

  let page: PDFPage = pdf.addPage(PAGE);
  let y = PAGE[1] - MARGIN;

  const draw = (
    text: string,
    x: number,
    options: { font?: PDFFont; size?: number; color?: typeof TEXT; align?: "left" | "right" } = {},
  ) => {
    const font = options.font ?? fonts.regular;
    const size = options.size ?? SIZE;
    const value = writable(font, text);
    const left = options.align === "right" ? x - font.widthOfTextAtSize(value, size) : x;
    page.drawText(value, { x: left, y, font, size, color: options.color ?? TEXT });
  };
  const rule = () => {
    page.drawLine({
      start: { x: MARGIN, y },
      end: { x: MARGIN + WIDTH, y },
      thickness: 0.6,
      color: RULE,
    });
  };

  // Company (left) and the document's title with its facts (right).
  const top = y;
  if (logo) {
    const scale = Math.min(140 / logo.width, 48 / logo.height, 1);
    const height = logo.height * scale;
    page.drawImage(logo, {
      x: MARGIN,
      y: y - height,
      width: logo.width * scale,
      height,
    });
    y -= height + 10;
  }
  y -= 12;
  draw(input.company.name, MARGIN, { font: fonts.bold, size: 12 });
  for (const line of input.company.lines) {
    if (!line) continue;
    y -= LEADING;
    draw(line, MARGIN, { color: MUTED });
  }
  const companyBottom = y;
  y = top - 16;
  draw(input.title, MARGIN + WIDTH, { font: fonts.bold, size: 16, align: "right" });
  for (const fact of input.meta) {
    y -= LEADING + 2;
    draw(`${fact.label}: ${fact.value}`, MARGIN + WIDTH, { align: "right" });
  }
  y = Math.min(y, companyBottom) - 28;

  // Customer.
  if (input.customer.heading) {
    draw(input.customer.heading.toUpperCase(), MARGIN, { font: fonts.bold, size: 8, color: MUTED });
    y -= LEADING;
  }
  draw(input.customer.name, MARGIN, { font: fonts.bold, size: 11 });
  for (const line of input.customer.lines) {
    if (!line) continue;
    y -= LEADING;
    draw(line, MARGIN);
  }
  y -= 28;

  // Lines.
  const xs: number[] = [];
  let x = MARGIN;
  for (const column of input.columns) {
    xs.push(x);
    x += column.width * WIDTH;
  }
  const edge = (index: number) =>
    input.columns[index]?.align === "right"
      ? (xs[index] as number) + (input.columns[index]?.width ?? 0) * WIDTH - 4
      : (xs[index] as number) + (index === 0 ? 0 : 4);
  const header = () => {
    input.columns.forEach((column, index) =>
      draw(column.label, edge(index), { font: fonts.bold, size: 8.5, align: column.align }),
    );
    y -= 6;
    rule();
    y -= LEADING;
  };
  const newPage = () => {
    page = pdf.addPage(PAGE);
    y = PAGE[1] - MARGIN - 12;
  };
  header();
  const firstWidth = (input.columns[0]?.width ?? 1) * WIDTH - 8;
  for (const row of input.rows) {
    const wrapped = wrap(fonts.regular, SIZE, row[0] ?? "", firstWidth);
    const height = wrapped.length * LEADING;
    if (y - height < MARGIN + 40) {
      newPage();
      header();
    }
    const rowTop = y;
    wrapped.forEach((line, index) => {
      y = rowTop - index * LEADING;
      draw(line, edge(0));
    });
    y = rowTop;
    row.slice(1).forEach((cell, offset) => {
      const index = offset + 1;
      draw(cell, edge(index), { align: input.columns[index]?.align ?? "left" });
    });
    y = rowTop - height - 4;
    rule();
    y -= LEADING;
  }

  // Totals, right-aligned.
  const totals = input.totals ?? [];
  if (y - totals.length * (LEADING + 2) < MARGIN + 40) newPage();
  y -= 4;
  for (const total of totals) {
    const font = total.strong ? fonts.bold : fonts.regular;
    const size = total.strong ? 11 : SIZE;
    draw(total.label, MARGIN + WIDTH - 110, { font, size, align: "right" });
    draw(total.value, MARGIN + WIDTH, { font, size, align: "right" });
    y -= LEADING + (total.strong ? 4 : 2);
  }

  // Notes.
  if (input.notes && input.notes.text.trim() !== "") {
    const lines = wrap(fonts.regular, SIZE, input.notes.text, WIDTH);
    if (y - (lines.length + 2) * LEADING < MARGIN + 40) newPage();
    y -= 16;
    draw(input.notes.heading, MARGIN, { font: fonts.bold });
    for (const line of lines) {
      y -= LEADING;
      if (y < MARGIN + 40) newPage();
      draw(line, MARGIN);
    }
  }

  // Footer on every page.
  const pages = pdf.getPages();
  pages.forEach((each, index) => {
    const text = writable(fonts.regular, input.footer(index + 1, pages.length));
    each.drawText(text, {
      x: MARGIN + WIDTH - fonts.regular.widthOfTextAtSize(text, 8),
      y: MARGIN - 20,
      font: fonts.regular,
      size: 8,
      color: MUTED,
    });
  });

  return pdf.save({ useObjectStreams: false });
}
