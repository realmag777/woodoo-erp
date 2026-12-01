// Pure parts of the REST API (DIRECTRICES 10): the list query and its Link header, the error
// format and the mapping of core errors to stable codes, the module route checks against the
// owner's manifest and their matching, the model paths, and the docs page view of a document.
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ChangeError } from "../changes/errors";
import { DataError } from "../data/errors";
import { ToolRefusal } from "../gateway/refusal";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import { createViewContext } from "../views/format";

import { docsView, textRuns } from "./docs-view";
import { errorFromException, errorResponse, RestError, restErrorStatus } from "./errors";
import { checkRestRoutes, matchRoute } from "./module-routes";
import { flatRecord, genericWrites, modelPath } from "./models";
import { linkHeader, listInputOf, PER_PAGE_MAX } from "./query";
import type { RestRouteDefinition } from "./types";

const logged = vi.hoisted(() => [] as unknown[]);
vi.mock("../logger", () => {
  const logger = {
    warn: (...args: unknown[]) => logged.push(args),
    error: (...args: unknown[]) => logged.push(args),
    info: () => undefined,
    debug: () => undefined,
    child: () => logger,
  };
  return { logger };
});

const context = createViewContext("en", (key) => `t:${key}`);

async function body(response: Response) {
  return (await response.json()) as {
    error: { code: string; message: string; details?: unknown[] };
  };
}

describe("list query", () => {
  const params = (text: string) => new URLSearchParams(text);

  it("reads q, filters, one sort, page and per_page", () => {
    expect(
      listInputOf(
        params(
          "q=ana&filter[city][contains]=Mad&filter[kind]=person&filter[tags][any]=a&" +
            "filter[tags][any]=b&filter[phone][empty]=x&sort=-name&page=2&per_page=10",
        ),
        (field) => (field === "kind" ? "in" : "eq"),
      ),
    ).toEqual({
      q: "ana",
      filters: [
        { field: "city", operator: "contains", values: ["Mad"] },
        { field: "kind", operator: "in", values: ["person"] },
        { field: "tags", operator: "any", values: ["a", "b"] },
        { field: "phone", operator: "empty", values: [] },
      ],
      sort: { field: "name", direction: "desc" },
      page: 2,
      pageSize: 10,
    });
    expect(listInputOf(params(""))).toEqual({ filters: [], sort: null, page: 1, pageSize: 25 });
  });

  it.each([
    [`per_page=${PER_PAGE_MAX + 1}`, "per_page"],
    ["per_page=0", "per_page"],
    ["page=-1", "page"],
    ["sort=a,b", "sort"],
    ["filter[a][like]=1", "filter[a][like]"],
    ["filter[A]=1", "filter[A]"],
    ["size=10", "size"],
    [`q=${"x".repeat(201)}`, "q"],
    [Array.from({ length: 21 }, (_, n) => `filter[f${n}]=1`).join("&"), "filter"],
  ])("refuses %s", (text, field) => {
    try {
      listInputOf(params(text));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(RestError);
      expect((error as RestError).code).toBe("validation_failed");
      expect((error as RestError).details?.[0]?.field).toBe(field);
    }
  });

  it("links the first, previous, next and last pages, keeping the query", () => {
    const url = new URL("http://x/api/v1/crm/contacts?q=a&page=2&per_page=10");
    const link = linkHeader(url, 2, 10, 35);
    expect(link).toBe(
      [
        '</api/v1/crm/contacts?q=a&page=1&per_page=10>; rel="first"',
        '</api/v1/crm/contacts?q=a&page=1&per_page=10>; rel="prev"',
        '</api/v1/crm/contacts?q=a&page=3&per_page=10>; rel="next"',
        '</api/v1/crm/contacts?q=a&page=4&per_page=10>; rel="last"',
      ].join(", "),
    );
    expect(linkHeader(url, 1, 10, 0)).not.toContain("next");
  });
});

describe("errors", () => {
  it("answers one JSON format with the code's status, never cached", async () => {
    const response = errorResponse("forbidden");
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await body(response)).toEqual({
      error: { code: "forbidden", message: expect.any(String) },
    });
    expect(restErrorStatus.validation_failed).toBe(422);
    expect(restErrorStatus.rate_limited).toBe(429);
  });

  it.each([
    [
      new RecordError("invalid", {}, { issues: [{ field: "name", messageKey: "v.required" }] }),
      422,
      "validation_failed",
    ],
    [new RecordError("not_found"), 404, "not_found"],
    [new RecordError("unknown_subject"), 404, "not_found"],
    [new RecordError("stale"), 409, "conflict"],
    [new RecordError("locked"), 409, "locked"],
    [new RecordError("unsupported"), 405, "method_not_allowed"],
    [new ChangeError("count_mismatch"), 409, "count_mismatch"],
    [new ChangeError("confirmation_expired"), 409, "confirmation_invalid"],
    [new ChangeError("operation_not_found"), 404, "not_found"],
    [new ChangeError("undo_refused", { reason: "changes.undo.hardDelete" }), 409, "conflict"],
    [new ChangeError("invalid_change_set"), 422, "validation_failed"],
    [new PermissionError("forbidden"), 403, "forbidden"],
    [new PermissionError("invalid_input"), 422, "validation_failed"],
    [new DataError("invalid_query"), 422, "validation_failed"],
    [new ToolRefusal("too_many", "More than 500."), 422, "validation_failed"],
    // A money filter in euros instead of cents (round 2): a 422, never a 500.
    [new ToolRefusal("invalid_query", "Cents."), 422, "validation_failed"],
    [new ToolRefusal("unknown_tool", "No."), 404, "not_found"],
    [z.object({ a: z.string() }).safeParse({}).error, 422, "validation_failed"],
    [new RestError("preview_required"), 400, "preview_required"],
  ])("maps %s", async (error, status, code) => {
    const response = errorFromException(error, context);
    expect(response.status).toBe(status);
    expect((await body(response)).error.code).toBe(code);
  });

  it("says why per field and hides anything unexpected", async () => {
    const invalid = await body(
      errorFromException(
        new RecordError("invalid", {}, { issues: [{ field: "name", messageKey: "v.required" }] }),
        context,
      ),
    );
    expect(invalid.error.details).toEqual([{ field: "name", message: "t:v.required" }]);
    const undo = await body(
      errorFromException(new ChangeError("undo_refused", { reason: "changes.undo.x" }), context),
    );
    expect(undo.error.message).toBe("t:changes.undo.x");

    const unexpected = errorFromException(new Error("select * from secrets"), context);
    expect(unexpected.status).toBe(500);
    const text = JSON.stringify(await body(unexpected));
    expect(text).not.toContain("secrets");
    expect(text).toContain('"code":"internal"');
    expect(logged.length).toBeGreaterThan(0);
  });
});

describe("module routes", () => {
  const route = (path: string, extra: Partial<RestRouteDefinition> = {}): RestRouteDefinition => ({
    method: "POST",
    path,
    name: `r_${path.replace(/[^a-z]/g, "")}`,
    description: "A route.",
    write: true,
    run: async () => ({ kind: "data", data: null }),
    ...extra,
  });

  it("keeps only routes declared by their owner, under its path, with a free name", () => {
    logged.length = 0;
    const good = route("/alpha/orders/:id/merge");
    const undeclared = route("/alpha/other");
    const foreign = route("/beta/orders", { name: "beta_orders" });
    const malformed = { ...route("/alpha/bad"), run: "no" };
    const reservedName = route("/alpha/apply", { name: "apply" });
    const sameAgain = route("/alpha/orders/:id/merge", { name: "other_name" });
    const stray = route("/alpha/stray");
    const kept = checkRestRoutes(
      {
        value: [good, undeclared, foreign, malformed, reservedName, sameAgain, stray] as never,
        steps: [
          {
            owner: "alpha",
            value: [good, undeclared, foreign, malformed, reservedName, sameAgain] as never,
          },
        ],
      },
      [
        {
          id: "alpha",
          restRoutes: [
            { method: "POST", path: "/alpha/orders/:id/merge" },
            { method: "POST", path: "/alpha/bad" },
            { method: "POST", path: "/alpha/apply" },
            { method: "POST", path: "/beta/orders" },
          ],
        },
      ],
    );
    expect(kept.map((entry) => [entry.owner, entry.route.path])).toEqual([
      ["alpha", "/alpha/orders/:id/merge"],
    ]);
    // Dropped ones are logged by method, path and reason only.
    expect(logged).toHaveLength(6);
    expect(JSON.stringify(logged)).toContain("not declared in the manifest");
    expect(JSON.stringify(logged)).toContain("not under the module's path");
  });

  it("matches a method and path, with its parameters", () => {
    const merge = route("/alpha/orders/:id/merge");
    const routes = [{ owner: "alpha", route: merge }];
    expect(matchRoute(routes, "POST", ["alpha", "orders", "42", "merge"])).toEqual({
      route: merge,
      params: { id: "42" },
    });
    expect(matchRoute(routes, "GET", ["alpha", "orders", "42", "merge"])).toBeNull();
    expect(matchRoute(routes, "POST", ["alpha", "orders", "42"])).toBeNull();
    expect(matchRoute(routes, "POST", ["alpha", "orders", "42", "split"])).toBeNull();
  });
});

describe("models", () => {
  const definition = {
    subject: "crm.contact",
    plural: "contacts",
    softDelete: true,
  } as Parameters<typeof modelPath>[0];

  it("derives the path from the subject and the plural", () => {
    expect(modelPath(definition)).toBe("crm/contacts");
    expect(modelPath({ ...definition, subject: "inventory.product", plural: undefined })).toBe(
      "inventory/products",
    );
  });

  it("knows what generic writes a model takes", () => {
    expect(genericWrites(definition)).toEqual({ create: true, update: true, delete: true });
    expect(genericWrites({ ...definition, serviceWrites: true })).toEqual({
      create: false,
      update: false,
      delete: false,
    });
    expect(genericWrites({ ...definition, operations: { update: false } })).toMatchObject({
      update: false,
    });
  });

  it("returns a record flat: its id and its fields", () => {
    expect(flatRecord({ id: "a", values: { name: "Ana" } })).toEqual({ id: "a", name: "Ana" });
  });
});

describe("docs page view", () => {
  it("splits bold and code runs", () => {
    expect(textRuns("**Writes:** use `PATCH` now")).toEqual([
      { kind: "bold", text: "Writes:" },
      { kind: "text", text: " use " },
      { kind: "code", text: "PATCH" },
      { kind: "text", text: " now" },
    ]);
  });

  it("lists rules, endpoints and the fields of each model", () => {
    const view = docsView({
      info: { description: "One.\n\n**Two**" },
      paths: {
        "/crm/contacts": {
          get: {
            summary: "List Contacts",
            tags: ["Contacts"],
            responses: {
              "200": {
                content: {
                  "application/json": {
                    schema: {
                      properties: { data: { items: { $ref: "#/components/schemas/crm.contact" } } },
                    },
                  },
                },
              },
            },
          },
          post: { summary: "Create" },
        },
        "/operations/apply": { post: { summary: "Apply" } },
      },
      components: {
        schemas: {
          "crm.contact": {
            properties: {
              id: { type: "string", readOnly: true },
              kind: { type: "string", enum: ["company", "person"] },
              price: { type: ["integer", "null"], "x-unit": "cents", "x-currency": "EUR" },
              company: { type: ["string", "null"], format: "uuid", "x-relation": "crm.contact" },
              tags: { type: "array", items: { type: "string" } },
              zona: { type: ["string", "null"], maxLength: 40, "x-custom-field": true },
            },
          },
          "crm.contact.create": { required: ["kind"] },
        },
      },
    });
    expect(view.rules).toHaveLength(2);
    expect(view.endpoints.map((endpoint) => `${endpoint.method} ${endpoint.path}`)).toEqual([
      "GET /crm/contacts",
      "POST /crm/contacts",
      "POST /operations/apply",
    ]);
    expect(view.models).toHaveLength(1);
    expect(view.models[0]).toMatchObject({ label: "Contacts", path: "/crm/contacts" });
    expect(view.models[0]?.fields).toEqual([
      { key: "id", type: "string", required: false, readOnly: true, custom: false, notes: "" },
      {
        key: "kind",
        type: "string",
        required: true,
        readOnly: false,
        custom: false,
        notes: "company, person",
      },
      {
        key: "price",
        type: "integer",
        required: false,
        readOnly: false,
        custom: false,
        notes: "cents (EUR)",
      },
      {
        key: "company",
        type: "string",
        required: false,
        readOnly: false,
        custom: false,
        notes: "→ crm.contact",
      },
      {
        key: "tags",
        type: "array of string",
        required: false,
        readOnly: false,
        custom: false,
        notes: "",
      },
      {
        key: "zona",
        type: "string",
        required: false,
        readOnly: false,
        custom: true,
        notes: "≤ 40",
      },
    ]);
  });
});
