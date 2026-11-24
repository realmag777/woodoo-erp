import { describe, expect, it } from "vitest";

import { htmlBytes, jpegBytes, pngBytes, svgBytes, webpBytes } from "@/tests/fixtures/images";

import { checkImage, randomObjectName, sniffImage } from "./images";

const text = (value: string) => Buffer.from(value, "utf8");

describe("image uploads (DIRECTRICES 14.5)", () => {
  it("recognises PNG, JPEG and WebP by their content", () => {
    expect(sniffImage(pngBytes)).toBe("png");
    expect(sniffImage(jpegBytes)).toBe("jpeg");
    expect(sniffImage(webpBytes)).toBe("webp");
    expect(checkImage(pngBytes, 1024)).toEqual({
      ok: true,
      kind: "png",
      mime: "image/png",
      ext: "png",
    });
    expect(checkImage(jpegBytes, 1024)).toMatchObject({ ok: true, mime: "image/jpeg", ext: "jpg" });
    expect(checkImage(webpBytes, 1024)).toMatchObject({
      ok: true,
      mime: "image/webp",
      ext: "webp",
    });
  });

  it("refuses SVG, HTML renamed to .png, GIF and truncated headers", () => {
    const gif = text("GIF89a\u0001\u0000\u0001\u0000");
    for (const bytes of [
      svgBytes,
      htmlBytes,
      gif,
      pngBytes.subarray(0, 10),
      jpegBytes.subarray(0, 8),
    ]) {
      expect(checkImage(bytes, 1024)).toEqual({ ok: false, reason: "not_an_image" });
    }
    // A RIFF that is not WebP (e.g. a WAV file).
    const wav = Buffer.concat([text("RIFF"), Buffer.alloc(4), text("WAVEfmt ")]);
    expect(sniffImage(wav)).toBeNull();
  });

  it("refuses a polyglot: a valid image header carrying markup", () => {
    for (const markup of [
      "<script>alert(1)</script>",
      "<svg onload=x>",
      "<HTML>",
      "javascript:x",
    ]) {
      const polyglot = Buffer.concat([pngBytes, text(markup)]);
      expect(checkImage(polyglot, 1024)).toEqual({ ok: false, reason: "unsafe" });
    }
    const jpegPolyglot = Buffer.concat([
      jpegBytes.subarray(0, 8),
      text("<iframe>"),
      jpegBytes.subarray(8),
    ]);
    expect(checkImage(jpegPolyglot, 1024)).toEqual({ ok: false, reason: "unsafe" });
  });

  it("refuses empty and oversized files", () => {
    expect(checkImage(new Uint8Array(), 1024)).toEqual({ ok: false, reason: "empty" });
    const big = Buffer.concat([pngBytes, Buffer.alloc(2048)]);
    expect(checkImage(big, 1024)).toEqual({ ok: false, reason: "too_large" });
  });

  it("names objects at random, never after the upload", () => {
    const first = randomObjectName("logos", "png");
    const second = randomObjectName("logos", "png");
    expect(first).toMatch(/^logos\/[0-9a-f-]{36}\.png$/);
    expect(first).not.toBe(second);
  });
});
