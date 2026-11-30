import { describe, expect, it } from "vitest";

import { demoTargetProblem } from "@/demo/target.mts";

const local = {
  SUPABASE_URL: "http://127.0.0.1:54321",
  DATABASE_URL: "postgresql://postgres.pooler-dev@127.0.0.1:54329/postgres",
  DATABASE_DIRECT_URL: "postgresql://postgres@localhost:54322/postgres",
};

describe("demoTargetProblem", () => {
  it("lets the demo run against the local stack", () => {
    expect(demoTargetProblem(local)).toBeNull();
    expect(demoTargetProblem({ ...local, DATABASE_DIRECT_URL: undefined })).toBeNull();
  });

  it("asks for .env.local when a required setting is missing", () => {
    expect(demoTargetProblem({ ...local, SUPABASE_URL: "" })).toMatch(/SUPABASE_URL.*env:local/);
    expect(demoTargetProblem({ SUPABASE_URL: local.SUPABASE_URL })).toMatch(/DATABASE_URL/);
  });

  it("refuses a cloud database, even with ALLOW_DEMO_SEED, and points to the deploy guide", () => {
    for (const name of ["SUPABASE_URL", "DATABASE_URL", "DATABASE_DIRECT_URL"] as const) {
      const cloud = "postgresql://postgres.ref@aws-0-eu-west-3.pooler.supabase.com:6543/postgres";
      const problem = demoTargetProblem({ ...local, ALLOW_DEMO_SEED: "1", [name]: cloud });
      expect(problem).toContain(name);
      expect(problem).toContain("docs/deploy.md step 5");
      expect(problem).not.toContain(cloud);
    }
  });

  it("refuses a value that is not a URL without echoing it", () => {
    const problem = demoTargetProblem({ ...local, DATABASE_URL: "not a url at all" });
    expect(problem).toMatch(/DATABASE_URL is not a URL/);
    expect(problem).not.toContain("at all");
  });
});
