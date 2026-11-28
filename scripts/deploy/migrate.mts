// The one migration command of a deployment (docs/deploy.md, step 4): applies the new migrations
// of supabase/migrations to the cloud database over DATABASE_DIRECT_URL (`supabase db push`),
// then writes the default role permissions and module states (`db:sync-permissions`, over
// DATABASE_URL). Safe to run again: applied migrations are skipped, the sync is idempotent.
// Usage: npm run deploy:migrate [-- --dry-run]   (environment: shell or .env.deploy, git-ignored)
import { checkDeployEnv } from "./env-rules.mts";
import { repoScript, requireEnv, supabase } from "./run.mts";

const dryRun = process.argv.includes("--dry-run");

try {
  requireEnv(checkDeployEnv(process.env, ["DATABASE_URL", "DATABASE_DIRECT_URL"]).problems);
  supabase(
    [
      "db",
      "push",
      `--remote=${process.env.DATABASE_DIRECT_URL}`,
      // Vault secrets of supabase/config.toml are local settings, never pushed.
      "--skip-vault",
      "--yes",
      ...(dryRun ? ["--dry-run"] : []),
    ],
    "supabase db push",
  );
  if (!dryRun) repoScript("scripts/db/sync-permissions.mts");
  console.log(dryRun ? "Dry run: nothing was applied." : "Migrations applied, permissions synced.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "deploy:migrate failed");
  process.exitCode = 1;
}
