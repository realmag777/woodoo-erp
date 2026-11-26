// The proxy's view of the enabled modules: cached for a while, and a failed read answers null with
// a warning (the proxy then lets the request through; the page checks again).
import { describe, expect, it, vi } from "vitest";

import { createProxyModuleStates } from "./proxy-states";
import type { ModuleManifest } from "./types";

const manifests = [{ id: "shop" }, { id: "other" }] as unknown as ModuleManifest[];

describe("proxy module states", () => {
  it("reads the states once per cache period", async () => {
    let clock = 0;
    const read = vi.fn(async () => ({ other: false }));
    const states = createProxyModuleStates({
      manifests,
      read,
      log: { warn: vi.fn() },
      now: () => clock,
    });
    expect([...((await states()) ?? [])]).toEqual(["shop"]);
    clock = 5_000;
    await states();
    expect(read).toHaveBeenCalledTimes(1);
    clock = 10_000;
    await states();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("answers null and warns when the states cannot be read", async () => {
    const warn = vi.fn();
    const states = createProxyModuleStates({
      manifests,
      read: async () => {
        throw new Error("connection refused");
      },
      log: { warn },
    });
    expect(await states()).toBeNull();
    expect(warn).toHaveBeenCalledWith("module states unavailable in the proxy", {
      error: expect.any(Error),
    });
  });
});
