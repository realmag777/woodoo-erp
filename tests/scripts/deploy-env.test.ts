// The production environment check (scripts/deploy/env-rules.mts, `npm run deploy:check-env`) and
// the demo password override of the cloud demo seed. Values are built at run time from random
// bytes: nothing here looks like a real key or password.
import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { demoPasswordFor, readDemoUsers } from "@/scripts/db/demo-users.mts";
import {
  checkDeployEnv,
  deployVariables,
  reportedNames,
  reportLines,
} from "@/scripts/deploy/env-rules.mts";

const random = (bytes = 24) => randomBytes(bytes).toString("base64url");

function postgres(host: string, port: number, user = "postgres.abcdefghijklmnop"): string {
  const url = new URL(`postgresql://${host}:${port}/postgres`);
  url.username = user;
  url.password = random(12);
  return url.toString();
}

function validEnv(): Record<string, string> {
  return {
    SUPABASE_URL: "https://abcdefghijklmnop.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: ["sb", "publishable", random()].join("_"),
    SUPABASE_SECRET_KEY: ["sb", "secret", random()].join("_"),
    DATABASE_URL: postgres("aws-0-eu-central-1.pooler.supabase.com", 6543),
    DATABASE_DIRECT_URL: postgres("aws-0-eu-central-1.pooler.supabase.com", 5432),
    WEBHOOK_SECRET_KEY: random(32),
    WEBHOOK_DELIVERY_SECRET: random(32),
  };
}

describe("checkDeployEnv", () => {
  it("accepts a complete production environment, optional variables unset", () => {
    expect(checkDeployEnv(validEnv())).toEqual({ problems: [], warnings: [] });
  });

  it("names every missing required variable", () => {
    const report = checkDeployEnv({});
    expect(report.problems.map((problem) => problem.name)).toEqual(
      deployVariables.filter((variable) => variable.required).map((variable) => variable.name),
    );
    expect(report.problems.every((problem) => problem.reason === "is not set")).toBe(true);
  });

  it("refuses wrong shapes: local or http URLs, wrong ports, short or reused secrets", () => {
    const env = validEnv();
    const report = checkDeployEnv({
      ...env,
      SUPABASE_URL: "http://127.0.0.1:54321",
      SUPABASE_PUBLISHABLE_KEY: "not-a-key",
      SUPABASE_SECRET_KEY: "not-a-key",
      DATABASE_URL: postgres("aws-0-eu-central-1.pooler.supabase.com", 5432),
      DATABASE_DIRECT_URL: postgres("aws-0-eu-central-1.pooler.supabase.com", 6543),
      WEBHOOK_SECRET_KEY: "short",
      WEBHOOK_DELIVERY_SECRET: "short",
      DATABASE_POOL_MAX: "0",
      LOG_LEVEL: "verbose",
    });
    expect(report.problems.map((problem) => problem.name)).toEqual([
      "SUPABASE_URL",
      "SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_SECRET_KEY",
      "DATABASE_URL",
      "DATABASE_DIRECT_URL",
      "WEBHOOK_SECRET_KEY",
      "WEBHOOK_DELIVERY_SECRET",
      "DATABASE_POOL_MAX",
      "LOG_LEVEL",
    ]);
  });

  it("refuses a database on this machine and a connection string without password", () => {
    const env = validEnv();
    const report = checkDeployEnv({
      ...env,
      DATABASE_URL: postgres("127.0.0.1", 6543),
      DATABASE_DIRECT_URL: "postgresql://postgres@db.abcdefghijklmnop.supabase.co:5432/postgres",
    });
    expect(report.problems).toEqual([
      { name: "DATABASE_URL", reason: expect.stringContaining("this machine") },
      { name: "DATABASE_DIRECT_URL", reason: expect.stringContaining("password") },
    ]);
  });

  it("refuses the same value for both keys and for both webhook secrets", () => {
    const env = validEnv();
    const report = checkDeployEnv({
      ...env,
      SUPABASE_SECRET_KEY: env.SUPABASE_PUBLISHABLE_KEY,
      WEBHOOK_DELIVERY_SECRET: env.WEBHOOK_SECRET_KEY,
    });
    expect(report.problems.map((problem) => problem.name)).toEqual([
      "SUPABASE_SECRET_KEY",
      "WEBHOOK_DELIVERY_SECRET",
    ]);
  });

  it("warns about local-only variables, and checks only the names asked for", () => {
    const env: Record<string, string> = {
      ...validEnv(),
      WEBHOOK_ALLOW_HOSTS: "127.0.0.1:3390",
      ALLOW_DEMO_SEED: "1",
    };
    expect(checkDeployEnv(env).warnings.map((warning) => warning.name)).toEqual([
      "WEBHOOK_ALLOW_HOSTS",
      "ALLOW_DEMO_SEED",
    ]);
    expect(checkDeployEnv({ DATABASE_URL: env.DATABASE_URL }, ["DATABASE_URL"])).toEqual({
      problems: [],
      warnings: [],
    });
  });

  it("reports names and reasons, never a value", () => {
    const env: Record<string, string> = {
      ...validEnv(),
      WEBHOOK_SECRET_KEY: "short",
      DATABASE_POOL_MAX: "8",
    };
    const lines = reportLines(checkDeployEnv(env), reportedNames(env)).join("\n");
    expect(lines).toContain("INVALID  WEBHOOK_SECRET_KEY");
    expect(lines).toContain("ok       DATABASE_POOL_MAX");
    expect(lines).not.toContain("LOG_LEVEL");
    for (const value of Object.values(env)) expect(lines).not.toContain(value);
    expect(reportLines(checkDeployEnv({}), reportedNames({}))[0]).toMatch(/^MISSING  SUPABASE_URL/);
  });
});

describe("demoPasswordFor", () => {
  const config = readDemoUsers();

  it("keeps the published password locally and takes the override for a cloud demo", () => {
    expect(demoPasswordFor(config, undefined)).toBe(config.password);
    const chosen = `Demo${random(9)}7`;
    expect(demoPasswordFor(config, chosen)).toBe(chosen);
  });

  it("refuses a weak override and the published one", () => {
    expect(() => demoPasswordFor(config, "short1")).toThrow(/12\+ characters/);
    expect(() => demoPasswordFor(config, config.password)).toThrow(/differ/);
  });
});
