import { afterEach, describe, expect, it, vi } from "vitest";

import {
  browserDecoder,
  fitWithin,
  prepareImage,
  renamed,
  toMegabytes,
  type Decoder,
  type Raster,
} from "./prepare-image";

const MB = 1024 * 1024;
const limits = { maxBytes: 3 * MB, maxSide: 2000 };

const fileOf = (size: number, name: string, type: string) =>
  new File([new Uint8Array(size)], name, { type });

interface Call {
  width: number;
  height: number;
  type: string;
  quality: number;
}

/**
 * A fake decoded picture of width x height. `sizeOf` gives the encoded size of a call; `writes`
 * is what the browser can encode (others come back as PNG, like a canvas does).
 */
function fakeDecoder(
  width: number,
  height: number,
  sizeOf: (call: Call) => number,
  writes: readonly string[] = ["image/webp", "image/jpeg", "image/png"],
) {
  const calls: Call[] = [];
  const closed = { value: false };
  const decode: Decoder = () =>
    Promise.resolve<Raster>({
      width,
      height,
      encode(w, h, type, quality) {
        const call = { width: w, height: h, type, quality };
        calls.push(call);
        const actual = writes.includes(type) ? type : "image/png";
        return Promise.resolve(new Blob([new Uint8Array(sizeOf(call))], { type: actual }));
      },
      close() {
        closed.value = true;
      },
    });
  return { decode, calls, closed };
}

describe("fitWithin", () => {
  it("scales the longest side down to the limit, keeping the proportions", () => {
    expect(fitWithin(4000, 3000, 2000)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(3000, 4000, 2000)).toEqual({ width: 1500, height: 2000 });
  });

  it("never scales up and never returns 0", () => {
    expect(fitWithin(800, 600, 2000)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(10_000, 1, 100)).toEqual({ width: 100, height: 1 });
  });
});

describe("renamed and toMegabytes", () => {
  it("gives the file the extension of its new type", () => {
    expect(renamed("IMG_0001.HEIC", "image/webp")).toBe("IMG_0001.webp");
    expect(renamed("foto.final.jpeg", "image/jpeg")).toBe("foto.final.jpg");
    expect(renamed("sin-extension", "image/png")).toBe("sin-extension.png");
    expect(renamed(".jpg", "image/webp")).toBe("image.webp");
    expect(renamed("raro", "image/gif")).toBe("raro.img");
  });

  it("rounds a limit to one decimal of a MB", () => {
    expect(toMegabytes(3 * MB)).toBe(3);
    expect(toMegabytes(512 * 1024)).toBe(0.5);
    expect(toMegabytes(1_500_000)).toBe(1.4);
  });
});

describe("prepareImage", () => {
  it("sends a small picture as it is", async () => {
    const file = fileOf(200_000, "foto.jpg", "image/jpeg");
    const fake = fakeDecoder(1200, 900, () => 1);
    expect(await prepareImage(file, limits, fake.decode)).toEqual({ ok: true, file });
    expect(fake.calls).toEqual([]);
    expect(fake.closed.value).toBe(true);
  });

  it("makes a phone photo smaller: WebP at 2000 px", async () => {
    const file = fileOf(7 * MB, "IMG_0001.JPG", "image/jpeg");
    const fake = fakeDecoder(4000, 3000, () => 900_000);
    const result = await prepareImage(file, limits, fake.decode);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.file.name).toBe("IMG_0001.webp");
    expect(result.file.type).toBe("image/webp");
    expect(result.file.size).toBe(900_000);
    expect(fake.calls).toEqual([{ width: 2000, height: 1500, type: "image/webp", quality: 0.85 }]);
    expect(fake.closed.value).toBe(true);
  });

  it("draws a light but very large picture again", async () => {
    const file = fileOf(500_000, "plano.webp", "image/webp");
    const fake = fakeDecoder(6000, 2000, () => 300_000);
    const result = await prepareImage(file, limits, fake.decode);
    expect(result.ok && result.file.name).toBe("plano.webp");
    expect(fake.calls[0]).toMatchObject({ width: 2000, height: 667 });
  });

  it("converts a small picture of a format the server does not take", async () => {
    const file = fileOf(100_000, "foto.gif", "image/gif");
    const fake = fakeDecoder(400, 300, () => 50_000);
    const result = await prepareImage(file, limits, fake.decode);
    expect(result.ok && result.file.type).toBe("image/webp");
    expect(fake.calls[0]).toMatchObject({ width: 400, height: 300 });
  });

  it("goes smaller and lighter until the file fits", async () => {
    const file = fileOf(9 * MB, "ruido.jpg", "image/jpeg");
    // Too heavy at 2000 and 1500 px, fits at 1125 px.
    const fake = fakeDecoder(4000, 3000, (call) => (call.width > 1200 ? 4 * MB : 2 * MB));
    const result = await prepareImage(file, limits, fake.decode);
    expect(result.ok).toBe(true);
    expect(fake.calls.map((call) => [call.width, call.quality])).toEqual([
      [2000, 0.85],
      [1500, 0.8],
      [1125, 0.75],
    ]);
  });

  it("refuses a picture still too heavy after every step, without sending it", async () => {
    const file = fileOf(9 * MB, "enorme.png", "image/png");
    const fake = fakeDecoder(4000, 3000, () => 4 * MB);
    expect(await prepareImage(file, limits, fake.decode)).toEqual({
      ok: false,
      reason: "too_large",
    });
    expect(fake.calls).toHaveLength(6);
    expect(fake.closed.value).toBe(true);
  });

  it("falls back to JPEG for a photo, PNG for a picture that may be transparent, without WebP", async () => {
    const noWebp = ["image/jpeg", "image/png"];
    const photo = fakeDecoder(4000, 3000, () => MB, noWebp);
    const fromJpeg = await prepareImage(
      fileOf(7 * MB, "a.jpg", "image/jpeg"),
      limits,
      photo.decode,
    );
    expect(fromJpeg.ok && fromJpeg.file.type).toBe("image/jpeg");
    expect(photo.calls.map((call) => call.type)).toEqual(["image/webp", "image/jpeg"]);

    const drawing = fakeDecoder(4000, 3000, () => MB, noWebp);
    const fromPng = await prepareImage(
      fileOf(7 * MB, "b.png", "image/png"),
      limits,
      drawing.decode,
    );
    expect(fromPng.ok && fromPng.file.type).toBe("image/png");
    expect(fromPng.ok && fromPng.file.name).toBe("b.png");
  });

  it("tries smaller when the browser cannot encode at all", async () => {
    const fake = fakeDecoder(4000, 3000, () => MB, []);
    // Every encode comes back as PNG: fine for a PNG source, a failure for a JPEG one.
    const jpeg = await prepareImage(fileOf(7 * MB, "a.jpg", "image/jpeg"), limits, fake.decode);
    expect(jpeg).toEqual({ ok: false, reason: "too_large" });
  });

  it("sends small files it cannot read as they are, so the server answers", async () => {
    const failing: Decoder = () => Promise.reject(new Error("cannot decode"));
    const text = fileOf(100, "foto.jpg", "image/jpeg");
    expect(await prepareImage(text, limits, failing)).toEqual({ ok: true, file: text });
    const svg = fileOf(100, "dibujo.svg", "image/svg+xml");
    expect(await prepareImage(svg, limits, failing)).toEqual({ ok: true, file: svg });
    const pdf = fileOf(100, "factura.pdf", "application/pdf");
    expect(await prepareImage(pdf, limits, failing)).toEqual({ ok: true, file: pdf });
  });

  it("refuses large files it cannot read, without sending them", async () => {
    const failing: Decoder = () => Promise.reject(new Error("cannot decode"));
    for (const [name, type] of [
      ["grande.jpg", "image/jpeg"],
      ["grande.svg", "image/svg+xml"],
      ["grande.zip", "application/zip"],
    ] as const) {
      expect(await prepareImage(fileOf(4 * MB, name, type), limits, failing)).toEqual({
        ok: false,
        reason: "not_an_image",
      });
    }
  });
});

describe("browserDecoder", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubCanvas(context: object | null) {
    const bitmap = { width: 4000, height: 3000, close: vi.fn() };
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => context,
      toBlob: (done: (blob: Blob | null) => void, type: string) =>
        done(new Blob([new Uint8Array(10)], { type })),
    };
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => Promise.resolve(bitmap)),
    );
    vi.stubGlobal("document", { createElement: () => canvas });
    return { bitmap, canvas };
  }

  it("draws the bitmap at the asked size, on white for JPEG", async () => {
    const context = {
      fillStyle: "",
      imageSmoothingQuality: "low",
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    };
    const { bitmap, canvas } = stubCanvas(context);
    const raster = await browserDecoder(new Blob());
    expect([raster.width, raster.height]).toEqual([4000, 3000]);

    const jpeg = await raster.encode(2000, 1500, "image/jpeg", 0.85);
    expect(jpeg?.type).toBe("image/jpeg");
    expect([canvas.width, canvas.height]).toEqual([2000, 1500]);
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 2000, 1500);
    expect(context.drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 2000, 1500);

    context.fillRect.mockClear();
    await raster.encode(2000, 1500, "image/webp", 0.85);
    expect(context.fillRect).not.toHaveBeenCalled();

    raster.close();
    expect(bitmap.close).toHaveBeenCalled();
  });

  it("gives null without a 2D context", async () => {
    stubCanvas(null);
    const raster = await browserDecoder(new Blob());
    expect(await raster.encode(10, 10, "image/webp", 0.85)).toBeNull();
  });
});
