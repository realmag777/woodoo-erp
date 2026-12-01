// What a new record's form starts with (user testing P, C07, J14).
import { describe, expect, it } from "vitest";

import type { ResolvedField } from "@/core/fields/types";

import { initialValue } from "./initial-value";

const base = { key: "x", label: "x", storage: { kind: "column", column: "x" }, custom: false };
const field = (def: Record<string, unknown>) =>
  ({ ...base, writable: true, ...def }) as unknown as ResolvedField;

const me = "11111111-1111-4111-8111-111111111111";

describe("initial values of a new record", () => {
  it("a yes/no and an option as written", () => {
    expect(initialValue(field({ type: "boolean", initial: true }), [], me)).toBe(true);
    expect(initialValue(field({ type: "boolean" }), [], me)).toBeUndefined();
    const unit = field({
      type: "choice",
      initial: "ud",
      options: [
        { value: "kg", label: "kg" },
        { value: "ud", label: "ud" },
      ],
    });
    expect(initialValue(unit, [], me)).toBe("ud");
    expect(initialValue({ ...unit, initial: "lb" } as ResolvedField, [], me)).toBeUndefined();
  });

  it("the first relation option (the pipeline's first stage)", () => {
    const stage = field({ type: "relation", target: "crm.stage", initial: "$first" });
    expect(initialValue(stage, [{ value: "nuevo" }, { value: "propuesta" }], me)).toBe("nuevo");
    expect(initialValue(stage, [], me)).toBeUndefined();
  });

  it("the signed-in person, only when offered", () => {
    const assignee = field({ type: "relation", target: "core.user", initial: "$me" });
    expect(initialValue(assignee, [{ value: me }], me)).toBe(me);
    expect(initialValue(assignee, [{ value: "otra" }], me)).toBeUndefined();
  });

  it("an option source's default (the company's general VAT)", () => {
    const vat = field({
      type: "choice",
      initial: "$default",
      options: [
        { value: "iva10", label: "IVA reducido" },
        { value: "iva21", label: "IVA general", isDefault: true },
      ],
    });
    expect(initialValue(vat, [], me)).toBe("iva21");
  });
});
