// The text a PDF of the core's template draws (core/pdf/document.ts): its content streams are
// Flate-compressed, and pdf-lib writes the standard fonts' text as hex strings (`<…> Tj`) in the
// WinAnsi encoding — read here as Latin-1, enough to find names, numbers and markup.
import { inflateSync } from "node:zlib";

export function pdfText(bytes: Uint8Array): string {
  const buffer = Buffer.from(bytes);
  const raw = buffer.toString("latin1");
  const texts: string[] = [];
  let at = 0;
  for (;;) {
    const start = raw.indexOf("stream", at);
    if (start < 0) break;
    const begin = raw.indexOf("\n", start) + 1;
    const end = raw.indexOf("endstream", begin);
    if (end < 0) break;
    let content: string;
    try {
      content = inflateSync(buffer.subarray(begin, end)).toString("latin1");
    } catch {
      content = "";
    }
    for (const match of content.matchAll(/<([0-9A-Fa-f]*)> Tj/g)) {
      // WinAnsi puts the euro sign at 0x80 (Latin-1 has a control character there).
      texts.push(
        Buffer.from(match[1] ?? "", "hex")
          .toString("latin1")
          .split(String.fromCharCode(0x80))
          .join("€"),
      );
    }
    at = end + "endstream".length;
  }
  return texts.join("\n");
}
