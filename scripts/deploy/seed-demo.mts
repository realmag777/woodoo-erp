// Optional: fills a cloud project with the demo company and its demo users (docs/deploy.md,
// step 5) — the same seed as `npm run db:seed` locally. Only for a demo deployment: it refuses
// without ALLOW_DEMO_SEED=1, and without DEMO_SEED_PASSWORD (the password in the repository is
// public, so the cloud demo accounts get this one instead).
// Usage: npm run deploy:seed-demo   (after deploy:migrate; environment: shell or .env.deploy)
import { demoPasswordFor, readDemoUsers } from "../db/demo-users.mts";

import { checkDeployEnv } from "./env-rules.mts";
import { repoScript, requireEnv, supabase } from "./run.mts";

try {
  if (process.env.ALLOW_DEMO_SEED !== "1") {
    throw new Error(
      "Refusing to seed demo data: set ALLOW_DEMO_SEED=1 for this run only (demo deployments).",
    );
  }
  if (!process.env.DEMO_SEED_PASSWORD?.trim()) {
    throw new Error("Set DEMO_SEED_PASSWORD: the demo accounts must not use the public password.");
  }
  demoPasswordFor(readDemoUsers(), process.env.DEMO_SEED_PASSWORD);
  requireEnv(
    checkDeployEnv(process.env, [
      "SUPABASE_URL",
      "SUPABASE_SECRET_KEY",
      "DATABASE_URL",
      "DATABASE_DIRECT_URL",
    ]).problems,
  );
  supabase(
    [
      "db",
      "query",
      `--remote=${process.env.DATABASE_DIRECT_URL}`,
      "--file",
      "supabase/seed.sql",
      "--yes",
    ],
    "company seed (supabase/seed.sql)",
  );
  repoScript("scripts/seed-users.mts");
  repoScript("scripts/db/seed-modules.mts");
  console.log("Demo company and demo users seeded.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "deploy:seed-demo failed");
  process.exitCode = 1;
}
