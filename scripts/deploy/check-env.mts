// Checks the production environment before a deploy (docs/deploy.md): every variable the
// production build reads is set and has the right shape. Prints names and reasons, never values;
// exits non-zero when something is missing or invalid.
// Usage: npm run deploy:check-env    (reads the shell environment and .env.deploy, git-ignored)
import { checkDeployEnv, reportedNames, reportLines } from "./env-rules.mts";

const report = checkDeployEnv(process.env);
for (const line of reportLines(report, reportedNames(process.env))) console.log(line);

if (report.problems.length > 0) {
  console.error(
    `\n${report.problems.length} variable(s) missing or invalid: see docs/deploy.md, steps 2 and 3.`,
  );
  process.exitCode = 1;
} else {
  console.log("\nThe production environment is complete.");
}
