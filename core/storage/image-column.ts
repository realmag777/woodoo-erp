// Image data columns of models (core/storage/record-images.ts): the declaration a model uses in
// its `dataColumns`, kept free of database code because model definitions are also read by
// proxy.ts and by browser bundles.
import type { DataColumnDef, ImageColumnSpec } from "../models/types";

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** The object names `randomObjectName` gives in `folder` (nothing else is accepted). */
export function objectNamePattern(folder: string): RegExp {
  return new RegExp(`^${folder}/${uuid}\.(?:png|jpg|webp)$`);
}

/**
 * An image data column of a model (`dataColumns: { image_path: imageColumn({...}) }`): text, the
 * object name of the current image or null. Its writes accept only names of the column's own
 * folder — the upload service's random names — so no input can point a record at another file.
 */
export function imageColumn(spec: ImageColumnSpec & { readonly label: string }): DataColumnDef {
  const pattern = objectNamePattern(spec.folder);
  return {
    label: spec.label,
    json: false,
    image: { bucket: spec.bucket, folder: spec.folder, maxBytes: spec.maxBytes },
    parse(value) {
      if (value === null || value === undefined || value === "") return { ok: true, value: null };
      if (typeof value === "string" && pattern.test(value)) return { ok: true, value };
      return { ok: false, issues: [{ field: "values", messageKey: "views.images.invalid" }] };
    },
    describe(value, context) {
      return typeof value === "string" && value !== "" ? context.label("views.images.set") : "";
    },
  };
}
