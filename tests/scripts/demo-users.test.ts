import { describe, expect, it } from "vitest";

import { roles } from "@/core/permissions/types";
import { assertDemoSeedTarget, readDemoUsers } from "@/scripts/db/demo-users.mts";

describe("demo users (supabase/seed-users.json)", () => {
  const config = readDemoUsers();

  it("has exactly one user per role, admin included", () => {
    expect(config.users.map((u) => u.role).sort()).toEqual([...roles].sort());
  });

  it("uses the agreed addresses", () => {
    expect(config.users.map((u) => u.email).sort()).toEqual([
      "admin@woodoo.test",
      "almacen@woodoo.test",
      "lectura@woodoo.test",
      "manager@woodoo.test",
      "ventas@woodoo.test",
    ]);
  });

  it("has a demo password that meets the Supabase Auth policy", () => {
    expect(config.password.length).toBeGreaterThanOrEqual(12);
    expect(config.password).toMatch(/[A-Za-z]/);
    expect(config.password).toMatch(/[0-9]/);
  });
});

describe("assertDemoSeedTarget", () => {
  const localApi = "http://127.0.0.1:54321";
  const localDb = "postgresql://postgres@127.0.0.1:54329/postgres";
  const target = (supabaseUrl: string | undefined, databaseUrl: string | undefined = localDb) => ({
    supabaseUrl,
    databaseUrl,
  });

  it.each([["http://127.0.0.1:54321"], ["http://localhost:54321"], ["http://[::1]:54321"]])(
    "allows the local Supabase %s",
    (url) => {
      expect(() => assertDemoSeedTarget(target(url), undefined)).not.toThrow();
    },
  );

  it.each([
    ["https://abcd.supabase.co"],
    ["http://127.0.0.1.evil.test:54321"],
    ["http://10.0.0.5:54321"],
    ["http://host.docker.internal:54321"],
  ])("refuses the Auth API %s without ALLOW_DEMO_SEED=1", (url) => {
    expect(() => assertDemoSeedTarget(target(url), undefined)).toThrow(/SUPABASE_URL.*not a local/);
    expect(() => assertDemoSeedTarget(target(url), "true")).toThrow(/not a local Supabase/);
  });

  it.each([
    ["postgresql://postgres@aws-0-eu-west-1.pooler.supabase.com:6543/postgres"],
    ["postgresql://postgres@db.example.com:5432/postgres"],
    ["postgresql://postgres@127.0.0.1.evil.test:54329/postgres"],
  ])("refuses the database %s even with a local Auth API", (url) => {
    expect(() => assertDemoSeedTarget(target(localApi, url), undefined)).toThrow(
      /DATABASE_URL.*not a local/,
    );
  });

  it("seeds remote targets only when ALLOW_DEMO_SEED=1", () => {
    const remote = target(
      "https://abcd.supabase.co",
      "postgresql://postgres@aws-0-eu-west-1.pooler.supabase.com:6543/postgres",
    );
    expect(() => assertDemoSeedTarget(remote, "1")).not.toThrow();
  });

  it.each([[undefined], [""], ["not a url"]])("refuses a missing or broken URL %j", (url) => {
    expect(() => assertDemoSeedTarget(target(url), "1")).toThrow(/SUPABASE_URL/);
    expect(() => assertDemoSeedTarget({ supabaseUrl: localApi, databaseUrl: url }, "1")).toThrow(
      /DATABASE_URL/,
    );
  });
});
