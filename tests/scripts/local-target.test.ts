// The local-stack guard (scripts/db/local-target.mts) and the test setups that rely on it: the
// Vitest and Playwright global setups refuse a DATABASE_URL that is not the local stack before
// anything connects — no restore, permission sync or clean-up reaches a real database.
import { afterEach, describe, expect, it, vi } from "vitest";

import { assertLocalDatabase, isLocalHost } from "@/scripts/db/local-target.mts";

const connections = vi.hoisted(() => ({ opened: 0 }));
vi.mock("postgres", () => ({
  default: () => {
    connections.opened++;
    throw new Error("no connection may be opened");
  },
}));

// No password in it (the secret scanner, rightly, reports any): the user name stands in.
const remote = "postgresql://someone@db.example.invalid:5432/postgres";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  connections.opened = 0;
});

describe("the local stack", () => {
  // "" stands for "not inside the container": an explicit undefined would take the default,
  // the real LOCAL_SUPABASE_HOST, which the Linux test container sets.
  it("is loopback, and host.docker.internal only inside the Linux test container", () => {
    for (const host of ["127.0.0.1", "localhost", "::1", "[::1]"]) {
      expect(isLocalHost(host, "")).toBe(true);
    }
    expect(isLocalHost("host.docker.internal", "")).toBe(false);
    expect(isLocalHost("host.docker.internal", "host.docker.internal")).toBe(true);
    // The container's variable never makes another host local.
    expect(isLocalHost("db.example.invalid", "db.example.invalid")).toBe(false);
    expect(isLocalHost("10.0.0.5", "host.docker.internal")).toBe(false);
  });

  it("refuses anything else, without the URL (it may hold a password) in the message", () => {
    expect(
      assertLocalDatabase("postgresql://u:p@127.0.0.1:54322/postgres", "DATABASE_URL", ""),
    ).toContain("127.0.0.1");
    expect(() => assertLocalDatabase(remote, "DATABASE_URL", "")).toThrow(
      /Refusing to run against db\.example\.invalid/,
    );
    expect(() => assertLocalDatabase(remote, "DATABASE_URL", "")).not.toThrow(/someone/);
    expect(() => assertLocalDatabase(undefined, "DATABASE_URL", "")).toThrow(/not set/);
    expect(() => assertLocalDatabase("not a url", "DATABASE_URL", "")).toThrow(/not set/);
  });
});

describe("the global setups", () => {
  it("Vitest's refuses a remote database before it connects", async () => {
    vi.stubEnv("DATABASE_URL", remote);
    vi.stubEnv("LOCAL_SUPABASE_HOST", "");
    const { default: setup } = await import("@/tests/global-setup");
    await expect(setup({ config: { env: { DATABASE_URL: remote } } } as never)).rejects.toThrow(
      /Refusing to run against db\.example\.invalid/,
    );
    expect(connections.opened).toBe(0);
  });

  it("Playwright's refuses a remote database before it connects", async () => {
    vi.stubEnv("DATABASE_URL", remote);
    vi.stubEnv("LOCAL_SUPABASE_HOST", "");
    const { default: globalSetup } = await import("@/e2e/global-setup");
    await expect(globalSetup()).rejects.toThrow(/Refusing to run against db\.example\.invalid/);
    expect(connections.opened).toBe(0);
  });
});
