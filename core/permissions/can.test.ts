import { describe, expect, it, vi } from "vitest";

import type { Actor } from "../db";

import { createCan } from "./can";

const actor = (): Actor => ({ kind: "human", userId: "00000000-0000-4000-8000-000000000001" });

describe("can (per-request cache)", () => {
  it("asks once per actor object, subject and level", async () => {
    const check = vi.fn(async (_: Actor, subject: string) => subject === "contacts");
    const can = createCan(check);
    const request = actor();

    expect(await can(request, "contacts", "read")).toBe(true);
    expect(await can(request, "contacts", "read")).toBe(true);
    expect(await can(request, "contacts", "write")).toBe(true);
    expect(await can(request, "invoices", "read")).toBe(false);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("asks again for a new actor object (the next request)", async () => {
    const check = vi.fn(async () => true);
    const can = createCan(check);

    await can(actor(), "contacts", "read");
    await can(actor(), "contacts", "read");
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("shares one pending check between concurrent callers", async () => {
    const check = vi.fn(async () => true);
    const can = createCan(check);
    const request = actor();

    await Promise.all([can(request, "x", "read"), can(request, "x", "read")]);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("does not remember a failed check", async () => {
    const check = vi
      .fn<(a: Actor, s: string) => Promise<boolean>>()
      .mockRejectedValueOnce(new Error("database down"))
      .mockResolvedValueOnce(true);
    const can = createCan(check);
    const request = actor();

    await expect(can(request, "x", "read")).rejects.toThrow("database down");
    expect(await can(request, "x", "read")).toBe(true);
  });
});
