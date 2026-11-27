// Module documents (DIRECTRICES 1.7, 14.1, 14.2): the generic route's logic — only declared
// documents of enabled modules, a malformed request or an unreadable record answers 404 (the same
// as a missing one), and a document is an attachment that runs nothing.
import { describe, expect, it } from "vitest";

import type { Engine } from "../engine";
import { PermissionError } from "../permissions/errors";
import type { ViewContext } from "../views/format";

import { documentHeaders, moduleDocumentResponse, safeFilename } from "./documents";
import type { ModuleManifest } from "./types";

const id = "5a1f0000-0000-4000-8000-000000000003";
const engine = (enabled: boolean) =>
  ({ modules: { isEnabled: () => enabled } }) as unknown as Engine;
const actor = { kind: "human", userId: "u" } as never;
const context = {} as ViewContext;

const manifest = (render: () => Promise<unknown>): ModuleManifest => ({
  id: "fixture",
  name: "fixture.name",
  version: "1.0.0",
  documents: { order: async () => ({ default: { render: render as never } }) },
});

const pdf = new TextEncoder().encode("%PDF-1.7");

describe("module documents", () => {
  it("serves a rendered document as a sandboxed attachment", async () => {
    const response = await moduleDocumentResponse(
      engine(true),
      [
        manifest(async () => ({
          filename: "P2026-0001.pdf",
          contentType: "application/pdf",
          bytes: pdf,
        })),
      ],
      actor,
      { module: "fixture", name: "order", id },
      context,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="P2026-0001.pdf"',
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(pdf);
  });

  it("answers 404 for a missing or unreadable record, an unknown document or a disabled module", async () => {
    const statuses = await Promise.all([
      moduleDocumentResponse(
        engine(true),
        [manifest(async () => null)],
        actor,
        { module: "fixture", name: "order", id },
        context,
      ),
      moduleDocumentResponse(
        engine(true),
        [manifest(async () => Promise.reject(new PermissionError("forbidden", { subject: "x" })))],
        actor,
        { module: "fixture", name: "order", id },
        context,
      ),
      moduleDocumentResponse(
        engine(true),
        [manifest(async () => null)],
        actor,
        { module: "fixture", name: "invoice", id },
        context,
      ),
      moduleDocumentResponse(
        engine(false),
        [manifest(async () => null)],
        actor,
        { module: "fixture", name: "order", id },
        context,
      ),
      moduleDocumentResponse(
        engine(true),
        [manifest(async () => null)],
        actor,
        { module: "fixture", name: "order", id: "1" },
        context,
      ),
      moduleDocumentResponse(
        engine(true),
        [],
        actor,
        { module: "other", name: "order", id },
        context,
      ),
    ]);
    expect(statuses.map((response) => response.status)).toEqual([404, 404, 404, 404, 404, 404]);
  });

  it("answers 500 without details when rendering fails", async () => {
    const response = await moduleDocumentResponse(
      engine(true),
      [manifest(async () => Promise.reject(new Error("select * from secrets")))],
      actor,
      { module: "fixture", name: "order", id },
      context,
    );
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("secrets");
  });

  it("keeps filenames to safe characters", () => {
    expect(safeFilename("A2026-0001.pdf")).toBe("A2026-0001.pdf");
    expect(safeFilename('a"; b\r\n.pdf')).toBe("a___b__.pdf");
    expect(safeFilename("..")).toBe("document.pdf");
    expect(safeFilename("")).toBe("document.pdf");
    expect(documentHeaders({ filename: "x.pdf", contentType: "application/pdf" })).toMatchObject({
      "Cache-Control": "private, no-store",
    });
  });
});
