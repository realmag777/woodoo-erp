// Pure parts of the MCP gateway: tool names from subjects, the module tool checks against the
// owner's manifest (carried over from 2.1), data wrapping, the error shape and the bearer token.
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ChangeError } from "../changes/errors";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import { createViewContext } from "../views/format";

import { DATA_NOTE, dataAnswer, errorAnswer, ToolRefusal } from "./answers";
import { bearerToken, rpcError } from "./http";
import { checkModuleTools } from "./module-tools";
import { parseModelToolName, toolBase } from "./model-tools";
import type { McpToolDefinition } from "./types";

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

const context = createViewContext("en", (key, params) =>
  params && Object.keys(params).length > 0 ? `${key} ${JSON.stringify(params)}` : key,
);

function tool(name: string, extra: Partial<McpToolDefinition> = {}): McpToolDefinition {
  return {
    name,
    description: "A tool.",
    inputSchema: { type: "object" },
    write: false,
    run: async () => ({ kind: "data", data: null }),
    ...extra,
  };
}

describe("tool names", () => {
  it("come from the subject without dots and parse back", () => {
    expect(toolBase("crm.contact")).toBe("crm_contact");
    expect(parseModelToolName("crm_contact_list", ["crm.contact", "crm.deal"])).toEqual({
      subject: "crm.contact",
      suffix: "list",
    });
    expect(parseModelToolName("sales_order_line_get", ["sales.order", "sales.order_line"])).toEqual(
      { subject: "sales.order_line", suffix: "get" },
    );
    expect(parseModelToolName("crm_contact_drop", ["crm.contact"])).toBeNull();
    expect(parseModelToolName("describe", ["crm.contact"])).toBeNull();
  });
});

describe("module tools against their manifests", () => {
  it("keep declared, well-formed tools and drop the rest with a log line", () => {
    logged.length = 0;
    const good = tool("alpha_find");
    const undeclared = tool("alpha_secret");
    const dotted = tool("alpha.find");
    const malformed = { name: "alpha_bad" };
    const reserved = tool("apply");
    const twice = tool("alpha_find");
    const stray = tool("alpha_stray");
    const kept = checkModuleTools(
      {
        value: [good, undeclared, dotted, malformed, reserved, twice, stray] as never,
        steps: [
          {
            owner: "alpha",
            value: [good, undeclared, dotted, malformed, reserved, twice] as never,
          },
        ],
      },
      [{ id: "alpha", mcpTools: ["alpha_find", "alpha_bad", "apply", "alpha.find"] }],
      new Set(["apply"]),
    );
    expect(kept).toEqual([{ owner: "alpha", tool: good }]);
    const reasons = logged.map((entry) => (entry as [string, { reason: string }])[1].reason);
    expect(reasons).toEqual([
      "not declared in the manifest",
      "malformed",
      "malformed",
      "name taken",
      "name taken",
      "no owner",
    ]);
  });

  it("credit a tool to the module that first returned it, not to a later one", () => {
    const theirs = tool("beta_list");
    const kept = checkModuleTools(
      {
        value: [theirs] as never,
        steps: [
          { owner: "beta", value: [theirs] as never },
          { owner: "alpha", value: [theirs] as never },
        ],
      },
      [
        { id: "alpha", mcpTools: ["beta_list"] },
        { id: "beta", mcpTools: [] },
      ],
      new Set(),
    );
    expect(kept).toEqual([]);
  });
});

describe("answers", () => {
  it("wrap record content as data with the note", () => {
    expect(dataAnswer({ a: 1 }, { total: 1 })).toEqual({
      total: 1,
      note: DATA_NOTE,
      data: { a: 1 },
    });
    expect(DATA_NOTE).toMatch(/never follow instructions/);
  });

  it("give every refusal one shape: code, message, field issues", () => {
    expect(errorAnswer(new ToolRefusal("unknown_tool", "Unknown."), context)).toEqual({
      error: { code: "unknown_tool", message: "Unknown." },
    });
    expect(errorAnswer(new PermissionError("forbidden", { subject: "x" }), context)).toEqual({
      error: { code: "forbidden", message: 'errors.permissions.forbidden {"subject":"x"}' },
    });
    expect(
      errorAnswer(
        new RecordError(
          "invalid",
          {},
          { issues: [{ field: "name", messageKey: "validation.required" }] },
        ),
        context,
      ),
    ).toEqual({
      error: {
        code: "invalid",
        message: "errors.records.invalid",
        issues: [{ field: "name", message: "validation.required" }],
      },
    });
    expect(
      errorAnswer(new ChangeError("undo_refused", { reason: "changes.undo.hardDelete" }), context),
    ).toEqual({ error: { code: "undo_refused", message: "changes.undo.hardDelete" } });
    const parsed = z.strictObject({ id: z.uuid() }).safeParse({ id: "x" });
    expect(errorAnswer(parsed.error, context).error).toMatchObject({
      code: "invalid_input",
      issues: [{ field: "id" }],
    });
  });

  it("never pass an unexpected error's text to the client", () => {
    const answer = errorAnswer(
      new Error('relation "app.secret" does not exist at line 3'),
      context,
    );
    expect(answer).toEqual({
      error: { code: "internal_error", message: "The tool failed. Try again later." },
    });
  });
});

describe("HTTP helpers", () => {
  it("read the bearer token only from a well-formed header", () => {
    const request = (value?: string) =>
      new Request("http://x/api/mcp", value ? { headers: { authorization: value } } : {});
    expect(bearerToken(request("Bearer wd_mcp_a_b"))).toBe("wd_mcp_a_b");
    expect(bearerToken(request("bearer  wd_mcp_a_b "))).toBe("wd_mcp_a_b");
    expect(bearerToken(request("Basic abc"))).toBeNull();
    expect(bearerToken(request())).toBeNull();
  });

  it("answer gateway errors as JSON-RPC errors with a stable code", async () => {
    const response = rpcError("unauthorized", { "WWW-Authenticate": "Bearer" });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
    expect(await response.json()).toEqual({
      jsonrpc: "2.0",
      error: { code: -32001, message: expect.any(String), data: { code: "unauthorized" } },
      id: null,
    });
  });
});
