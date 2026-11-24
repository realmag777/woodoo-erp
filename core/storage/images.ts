// Image uploads (DIRECTRICES 14.5): the type comes from the content, never from the file name or
// the browser's declared type. An allow-list of raster formats — PNG, JPEG, WebP; SVG is refused
// (it is a document that can carry scripts) — a size limit, a refusal of files that carry
// markup next to a valid header (polyglots), and random object names. The reusable part of the
// company logo upload; product images (stage 4) use the same checks.
import { randomUUID } from "node:crypto";

export const imageKinds = {
  png: { mime: "image/png", ext: "png" },
  jpeg: { mime: "image/jpeg", ext: "jpg" },
  webp: { mime: "image/webp", ext: "webp" },
} as const;

export type ImageKind = keyof typeof imageKinds;
export type ImageMime = (typeof imageKinds)[ImageKind]["mime"];

export const imageRefusals = ["empty", "too_large", "not_an_image", "unsafe"] as const;
export type ImageRefusal = (typeof imageRefusals)[number];

export type ImageCheck =
  | { readonly ok: true; readonly kind: ImageKind; readonly mime: ImageMime; readonly ext: string }
  | { readonly ok: false; readonly reason: ImageRefusal };

const startsWith = (bytes: Uint8Array, prefix: readonly number[], offset = 0) =>
  bytes.length >= offset + prefix.length &&
  prefix.every((byte, index) => bytes[offset + index] === byte);

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * The format of an image by its first bytes and structure, or null:
 * - PNG: the 8-byte signature followed by the IHDR chunk;
 * - JPEG: SOI and a marker (FF D8 FF), ending with EOI (FF D9);
 * - WebP: a RIFF container of type WEBP with a VP8 / VP8L / VP8X chunk.
 */
export function sniffImage(bytes: Uint8Array): ImageKind | null {
  if (startsWith(bytes, PNG_SIGNATURE) && startsWith(bytes, ascii("IHDR"), 12)) return "png";
  if (
    startsWith(bytes, [0xff, 0xd8, 0xff]) &&
    bytes.length >= 4 &&
    bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9
  ) {
    return "jpeg";
  }
  if (
    startsWith(bytes, ascii("RIFF")) &&
    startsWith(bytes, ascii("WEBP"), 8) &&
    startsWith(bytes, ascii("VP8"), 12)
  ) {
    return "webp";
  }
  return null;
}

// Markup a browser could run if it ever treated the bytes as a document. Images carry none of
// these; a file that does is a polyglot and is refused, even with a valid image header.
const markers = [
  "<script",
  "<html",
  "<svg",
  "<?xml",
  "<!doctype",
  "<iframe",
  "<body",
  "javascript:",
];

function carriesMarkup(bytes: Uint8Array): boolean {
  // Latin-1 keeps one character per byte; lower case finds every spelling.
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    .toString("latin1")
    .toLowerCase();
  return markers.some((marker) => text.includes(marker));
}

/** Checks an uploaded image: not empty, at most `maxBytes`, a known format, no markup. */
export function checkImage(bytes: Uint8Array, maxBytes: number): ImageCheck {
  if (bytes.length === 0) return { ok: false, reason: "empty" };
  if (bytes.length > maxBytes) return { ok: false, reason: "too_large" };
  const kind = sniffImage(bytes);
  if (!kind) return { ok: false, reason: "not_an_image" };
  if (carriesMarkup(bytes)) return { ok: false, reason: "unsafe" };
  return { ok: true, kind, ...imageKinds[kind] };
}

/** A random object name in `folder` (the uploaded file name is never used). */
export function randomObjectName(folder: string, ext: string): string {
  return `${folder}/${randomUUID()}.${ext}`;
}
