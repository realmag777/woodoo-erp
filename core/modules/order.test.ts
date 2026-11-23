import { describe, expect, it } from "vitest";

import { ModuleError } from "./errors";
import { resolveOrder } from "./order";
import type { ModuleManifest } from "./types";

const mod = (id: string, dependencies: string[] = []): ModuleManifest => ({
  id,
  name: `${id}.module.name`,
  version: "1.0.0",
  dependencies,
});

function errorOf(run: () => unknown): ModuleError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ModuleError);
    return error as ModuleError;
  }
  throw new Error("expected an error");
}

describe("dependency order", () => {
  it("puts dependencies first and otherwise keeps list order", () => {
    const order = resolveOrder([
      mod("invoicing", ["sales", "contacts"]),
      mod("reports"),
      mod("sales", ["products", "contacts"]),
      mod("contacts"),
      mod("products"),
    ]);

    expect(order).toEqual(["products", "contacts", "sales", "invoicing", "reports"]);
  });

  it("names the module and the missing dependency", () => {
    const error = errorOf(() => resolveOrder([mod("sales", ["contacts"])]));

    expect(error.code).toBe("module_dependency_missing");
    expect(error.messageKey).toBe("errors.modules.dependencyMissing");
    expect(error.params).toEqual({ module: "sales", dependency: "contacts" });
    expect(error.message).toContain("sales");
    expect(error.message).toContain("contacts");
  });

  it("lists the modules of a cycle", () => {
    const error = errorOf(() =>
      resolveOrder([mod("a", ["b"]), mod("b", ["c"]), mod("c", ["a"]), mod("d")]),
    );

    expect(error.code).toBe("module_dependency_cycle");
    expect(error.params).toEqual({ cycle: ["a", "b", "c", "a"] });
  });

  it("treats a module that depends on itself as a cycle", () => {
    expect(errorOf(() => resolveOrder([mod("a", ["a"])])).params).toEqual({ cycle: ["a", "a"] });
  });
});
