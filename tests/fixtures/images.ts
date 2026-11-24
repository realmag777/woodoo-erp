// Small image files for upload tests (DIRECTRICES 14.5): real 1 x 1 PNG and WebP images and a
// minimal JPEG (SOI, an APP0 marker, EOI), plus helpers for refused uploads.

/** A real 1 x 1 PNG. */
export const pngBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/** A real 1 x 1 WebP. */
export const webpBytes = Buffer.from(
  "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA",
  "base64",
);

/** SOI, an APP0 marker, some data, EOI. */
export const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);

export const svgBytes = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  "utf8",
);

export const htmlBytes = Buffer.from(
  "<!doctype html><html><body><script>alert(1)</script></body></html>",
  "utf8",
);

/** A PNG header followed by a script: valid magic bytes, markup inside. */
export const polyglotBytes = Buffer.concat([
  pngBytes,
  Buffer.from("<script>alert(1)</script>", "utf8"),
]);

/** A PNG padded past `size` bytes. */
export function oversizedPng(size: number): Buffer {
  return Buffer.concat([pngBytes, Buffer.alloc(size + 1 - pngBytes.length)]);
}
