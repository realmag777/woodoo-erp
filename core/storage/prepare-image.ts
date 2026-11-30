// Browser side of image uploads: an ordinary phone photo (3–8 MB, 4000 x 3000) is larger than
// what a Server Action may carry (next.config.ts `serverActions.bodySizeLimit`, under Vercel's
// 4.5 MB request limit), so a picture that is too heavy or too large is drawn smaller on a canvas
// and encoded again (WebP, else JPEG, or PNG to keep transparency) before it is sent. A file still
// over the limit is refused here with the same message as the server's, without sending it. This
// is a convenience only: the server checks every file again (core/storage/images.ts checkImage).

/** The refusals decided in the browser (a subset of the server's ImageRefusal). */
export type PreparedRefusal = "too_large" | "not_an_image";

export type PreparedImage =
  | { readonly ok: true; readonly file: File }
  | { readonly ok: false; readonly reason: PreparedRefusal };

export interface ImageLimits {
  /** The stored image's size limit (the server's). */
  readonly maxBytes: number;
  /** The longest side, in pixels, of a picture that is drawn again. */
  readonly maxSide: number;
}

/** The longest side of a record picture: sharp on any screen, light to store. */
export const DEFAULT_MAX_SIDE = 2000;

/** A size limit in MB with at most one decimal, for messages ("hasta 3 MB"). */
export function toMegabytes(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

/** A decoded picture that can be drawn again at a smaller size. */
export interface Raster {
  readonly width: number;
  readonly height: number;
  /** Draws the picture at width x height and encodes it; null when the browser cannot. */
  encode(width: number, height: number, type: string, quality: number): Promise<Blob | null>;
  close(): void;
}

export type Decoder = (file: Blob) => Promise<Raster>;

// The formats the server accepts as they are.
const accepted = new Set(["image/png", "image/jpeg", "image/webp"]);

// Tried in turn: each step a bit smaller and a bit lighter, until the file fits.
const qualities = [0.85, 0.8, 0.75, 0.7, 0.65, 0.6];
const SHRINK = 0.75;

/** width x height scaled down (never up) so that the longest side is at most `maxSide`. */
export function fitWithin(
  width: number,
  height: number,
  maxSide: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

const extensions: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
};

/** The file name with the extension of its new type ("IMG_0001.HEIC" → "IMG_0001.webp"). */
export function renamed(name: string, type: string): string {
  const base = name.replace(/\.[^./\\]*$/, "") || "image";
  return `${base}.${extensions[type] ?? "img"}`;
}

/**
 * Encodes at width x height: WebP first (it keeps transparency); where the browser cannot write
 * WebP (it returns PNG instead), PNG for a picture that may be transparent, else JPEG.
 */
async function encodeSmaller(
  raster: Raster,
  width: number,
  height: number,
  mayBeTransparent: boolean,
  quality: number,
): Promise<Blob | null> {
  const webp = await raster.encode(width, height, "image/webp", quality);
  if (webp?.type === "image/webp") return webp;
  const fallback = mayBeTransparent ? "image/png" : "image/jpeg";
  const blob = await raster.encode(width, height, fallback, quality);
  return blob?.type === fallback ? blob : null;
}

/**
 * The file to upload: the chosen file itself when it already fits, a smaller copy when it is too
 * heavy or too large, or a refusal. Files the browser cannot read as a picture (an SVG, a text
 * file renamed .jpg) are sent as they are when small, so the server gives its own answer; when
 * large they are refused here.
 */
export async function prepareImage(
  file: File,
  limits: ImageLimits,
  decode: Decoder = browserDecoder,
): Promise<PreparedImage> {
  const asIs = (): PreparedImage =>
    file.size <= limits.maxBytes ? { ok: true, file } : { ok: false, reason: "not_an_image" };
  // SVG is a document, never drawn here: the server refuses it.
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") return asIs();
  let raster: Raster;
  try {
    raster = await decode(file);
  } catch {
    return asIs();
  }
  try {
    const longest = Math.max(raster.width, raster.height);
    if (file.size <= limits.maxBytes && longest <= limits.maxSide && accepted.has(file.type)) {
      return { ok: true, file };
    }
    const mayBeTransparent = file.type !== "image/jpeg";
    let side = Math.min(limits.maxSide, longest);
    for (const quality of qualities) {
      const size = fitWithin(raster.width, raster.height, side);
      const blob = await encodeSmaller(raster, size.width, size.height, mayBeTransparent, quality);
      if (blob && blob.size > 0 && blob.size <= limits.maxBytes) {
        return {
          ok: true,
          file: new File([blob], renamed(file.name, blob.type), { type: blob.type }),
        };
      }
      side = Math.round(side * SHRINK);
    }
    return { ok: false, reason: "too_large" };
  } finally {
    raster.close();
  }
}

/** Decodes with the browser (EXIF orientation applied) and draws on a canvas. */
export async function browserDecoder(file: Blob): Promise<Raster> {
  const bitmap = await createImageBitmap(file);
  return {
    width: bitmap.width,
    height: bitmap.height,
    encode(width, height, type, quality) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) return Promise.resolve(null);
      // JPEG has no transparency: a white background instead of black.
      if (type === "image/jpeg") {
        context.fillStyle = "#fff";
        context.fillRect(0, 0, width, height);
      }
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, width, height);
      return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    },
    close() {
      bitmap.close();
    },
  };
}
