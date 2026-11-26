// Image data columns (core/storage/image-column.ts) and their addresses (image-url.ts): only the
// upload service's own random names are accepted, and a new image is a new address.
import { describe, expect, it } from "vitest";

import { imageColumn, objectNamePattern } from "./image-column";
import { recordImageUrl } from "./image-url";
import { randomObjectName } from "./images";

const column = imageColumn({
  label: "x.fields.image",
  bucket: "inventory",
  folder: "products",
  maxBytes: 1024,
});

describe("image columns", () => {
  it("accept the upload's names of their folder, or nothing", () => {
    const name = randomObjectName("products", "webp");
    expect(objectNamePattern("products").test(name)).toBe(true);
    expect(column.parse(name)).toEqual({ ok: true, value: name });
    expect(column.parse(null)).toEqual({ ok: true, value: null });
    expect(column.parse("")).toEqual({ ok: true, value: null });
    expect(column.image).toEqual({ bucket: "inventory", folder: "products", maxBytes: 1024 });
  });

  it.each([
    "logos/00000000-0000-4000-8000-000000000001.png",
    "products/../logos/x.png",
    "products/00000000-0000-4000-8000-000000000001.svg",
    "products/foto.png",
    42,
  ])("refuse %s", (value) => {
    expect(column.parse(value)).toEqual({
      ok: false,
      issues: [{ field: "values", messageKey: "views.images.invalid" }],
    });
  });

  it("describe a set image in the undo preview, and none as empty", () => {
    const context = { label: (key: unknown) => `t:${String(key)}` } as never;
    expect(column.describe("products/x.png", context)).toBe("t:views.images.set");
    expect(column.describe(null, context)).toBe("");
  });

  it("give each image its own address", () => {
    expect(
      recordImageUrl(
        "inventory.product",
        "00000000-0000-4000-8000-000000000009",
        "image_path",
        "products/7d1f2a3b-0000-4000-8000-000000000001.png",
      ),
    ).toBe(
      "/api/images/inventory.product/00000000-0000-4000-8000-000000000009/image_path?v=7d1f2a3b-0000-4000-8000-000000000001",
    );
  });
});
