// Secret scan (DIRECTRICES 2.1, 14.8): gitleaks over the git history and the working tree.
// A self-test first proves on a throwaway clone that a committed fake key fails the scan and
// that the by-path allow-list only covers what it should. Usage: node scripts/security/secrets.mts
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

import { ensureDocker, SecurityCheckError } from "./docker.mts";
import {
  copyWorkingTree,
  createScratch,
  GITLEAKS_IMAGE,
  removeScratch,
  scanHistory,
  scanTree,
  workingTreeFiles,
  type ScanResult,
} from "./gitleaks.mts";

const repoDir = fileURLToPath(new URL("../..", import.meta.url));
const configFile = join(repoDir, ".gitleaks.toml");

// Fake secrets are built at run time so this file never contains a string the scanner flags.
function randomText(length: number): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from(randomBytes(length), (byte) => alphabet[byte % alphabet.length]).join("");
}

const fakeGithubToken = () => `ghp_${randomText(36)}`;
// Split so that no literal key prefix sits next to key-like text in this file.
const fakeSupabaseKey = (kind: "secret" | "publishable") => `sb_${kind}_${randomText(31)}`;
// A WooDoo access key (core/keys/format.ts), joined so no key-shaped literal sits in this file.
const fakeAccessKey = (type: "mcp" | "rest") =>
  ["wd", type, randomText(8), randomText(43)].join("_");
const postgresUrl = (user: string, password: string, host: string) =>
  ["postgresql:", "", `${user}:${password}@${host}`, "postgres"].join("/");
// `<target> process.env.X ?? "<value>"`; the operator is joined in so no fallback sits in this file.
const envFallback = (target: string, value: string) =>
  [`${target} process.env.SETTING`, `"${value}"`].join(" ?? ");
// `name<separator>value`, joined so that no secret name sits next to a value in this file.
const pair = (name: string, value: string, separator: string) => [name, value].join(separator);
const anyUrl = (scheme: string, user: string, password: string, rest: string) =>
  [`${scheme}:`, "", `${[user, password].join(":")}@${rest}`].join("/");

function write(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function git(cwd: string, ...args: string[]): void {
  execFileSync(
    "git",
    ["-c", "user.name=selftest", "-c", "user.email=selftest@example.invalid", ...args],
    {
      cwd,
      stdio: "ignore",
    },
  );
}

interface Expectation {
  name: string;
  scan: () => ScanResult;
  leaks: boolean;
}

function selfTest(scratch: string): void {
  const token = fakeGithubToken();

  // A clone of the real repository with one more commit that adds a fake key.
  const clone = join(scratch, "clone");
  execFileSync("git", ["clone", "--quiet", "--no-hardlinks", repoDir, clone], { stdio: "ignore" });
  write(join(clone, "app", "selftest-leak.ts"), `export const token = "${token}";\n`);
  git(clone, "add", "app/selftest-leak.ts");
  git(clone, "commit", "--quiet", "-m", "selftest: fake key");
  const cloneTree = join(scratch, "clone-tree");
  copyWorkingTree(clone, cloneTree, workingTreeFiles(clone));

  const pooler = "aws-0-eu-west-1.pooler.supabase.com:6543";
  // Single-file trees: [name, file, content, should be reported]. Covers the by-file
  // allow-list (DIRECTRICES 2.1) and this project's own secret formats.
  const treeCases: Array<[string, string, string, boolean]> = [
    ["key in supabase/seed.sql (allow-listed)", "supabase/seed.sql", `select '${token}';`, false],
    [
      "key in supabase/seed-users.json (allow-listed)",
      "supabase/seed-users.json",
      `{ "password": "${token}" }`,
      false,
    ],
    [
      "key in another supabase JSON file",
      "supabase/other.json",
      `{ "password": "${token}" }`,
      true,
    ],
    [
      "key in a seed JSON file outside supabase/",
      "scripts/seed-users.json",
      `{ "password": "${token}" }`,
      true,
    ],
    [
      "key in docs/demo-credentials.md (allow-listed)",
      "docs/demo-credentials.md",
      `| admin | ${token} |`,
      false,
    ],
    ["key in the root README.md", "README.md", `| demo admin | ${token} |`, true],
    [
      "key in a demo-credentials.md elsewhere",
      "docs/other/demo-credentials.md",
      `token: ${token}`,
      true,
    ],
    ["key in a migration", "supabase/migrations/0001_x.sql", `select '${token}';`, true],
    [
      "Supabase secret key in code",
      "app/db.ts",
      `createClient(url, "${fakeSupabaseKey("secret")}");`,
      true,
    ],
    [
      "Supabase publishable key in code (public by design)",
      "app/db.ts",
      `createClient(url, "${fakeSupabaseKey("publishable")}");`,
      false,
    ],
    [
      "WooDoo MCP access key in code",
      "app/mcp.ts",
      `await verifyKey("${fakeAccessKey("mcp")}", "mcp");`,
      true,
    ],
    [
      "WooDoo REST access key in a test file",
      "tests/keys.test.ts",
      `const presented = ["${fakeAccessKey("rest")}"];`,
      true,
    ],
    [
      "WooDoo access key glued to other text on both sides",
      "app/backup.ts",
      `const id = "x_${fakeAccessKey("mcp")}_backup2";`,
      true,
    ],
    [
      "Postgres URL with a password in code",
      "app/db.ts",
      `const url = "${postgresUrl(`postgres.${randomText(8)}`, randomText(32), pooler)}";`,
      true,
    ],
    [
      "Postgres URL with a password in an env file",
      ".env.production",
      `DATABASE_URL=${postgresUrl("postgres.x", randomText(20), pooler)}`,
      true,
    ],
    [
      "Postgres URL with the default password on a remote host",
      "app/db.ts",
      `const url = "${postgresUrl("postgres", "postgres", "db.example.com:5432")}";`,
      true,
    ],
    [
      "Postgres URL with an upper-case scheme",
      "app/db.ts",
      `const url = "${postgresUrl("user", randomText(12), "db.example.com").toUpperCase()}";`,
      true,
    ],
    [
      "Postgres URL with a hardcoded fallback password in a template",
      "app/db.ts",
      `const url = \`${postgresUrl("postgres.x", `\${process.env.DB_PW ?? "${randomText(16)}"}`, "db.example.com:5432")}\`;`,
      true,
    ],
    [
      "Postgres URL with a ${name} placeholder password (rule exception)",
      "app/db.ts",
      `const url = \`${postgresUrl("postgres.x", "${password}", "db.example.com:5432")}\`;`,
      false,
    ],
    [
      "Postgres URL with the local default password on 127.0.0.1 (rule exception)",
      "app/db.ts",
      `const url = "${postgresUrl("postgres", "postgres", "127.0.0.1:54322")}";`,
      false,
    ],
    [
      "hardcoded fallback for a secret variable",
      "app/db.ts",
      `const dbPassword = ${envFallback("", randomText(20)).trim()};`,
      true,
    ],
    [
      "hardcoded fallback for a secret object property",
      "app/db.ts",
      `new Pool({ host: "db.x.supabase.co", ${envFallback("password:", randomText(20))} });`,
      true,
    ],
    [
      "fallback for a non-secret setting",
      "app/db.ts",
      `const region = ${envFallback("", "eu-west-1").trim()};`,
      false,
    ],
    [
      "fallback for an ordinary *Key name (sortKey)",
      "app/model.ts",
      'const sortKey = opts.sort ?? "created_at";',
      false,
    ],
    [
      "fallback for an ordinary *Key name (cacheKey)",
      "app/model.ts",
      'const cacheKey = options.cache || "default-cache";',
      false,
    ],
    [
      "hardcoded fallback for a secret key compound (serviceRoleKey)",
      "app/db.ts",
      `const serviceRoleKey = ${envFallback("", randomText(20)).trim()};`,
      true,
    ],
    [
      "nodemailer auth pass literal",
      "app/mail.ts",
      `createTransport({ auth: { user: "facturas@example.es", ${pair("pass", `"${randomText(20)}"`, ": ")} } });`,
      true,
    ],
    [
      "SMTP_PASS fallback",
      "app/mail.ts",
      `const SMTP_PASS = ${envFallback("", randomText(20)).trim()};`,
      true,
    ],
    [
      "Supabase password policy name in config.toml",
      "supabase/config.toml",
      `[auth]\n${pair("password_requirements", '"lower_upper_letters_digits"', " = ")}\n`,
      false,
    ],
    [
      "password literal next to a policy-like name in config.toml",
      "supabase/config.toml",
      `[auth]\n${pair("password_requirements", `"${randomText(20)}"`, " = ")}\n`,
      true,
    ],
    [
      "SMTP_PASS in docker-compose.yml",
      "docker-compose.yml",
      `services:\n  app:\n    environment:\n      ${pair("SMTP_PASS", randomText(20), ": ")}`,
      true,
    ],
    [
      "redis URL with an empty user and a password",
      "app/cache.ts",
      `const url = "${anyUrl("redis", "", randomText(12), "cache.example.com:6379")}";`,
      true,
    ],
    [
      "mongodb+srv URL with a password",
      "app/db.ts",
      `const url = "${anyUrl("mongodb+srv", "u", randomText(12), "cluster0.example.net/db")}";`,
      true,
    ],
    [
      "name that only starts like pass (passed)",
      "app/x.ts",
      'const o = { passed: "abcdefgh" };',
      false,
    ],
    [
      "name that ends like pass (bypass)",
      "app/x.ts",
      'const o = { bypass: "something-long" };',
      false,
    ],
  ];

  const expectations: Expectation[] = [
    {
      name: "fake key committed to git history",
      scan: () => scanHistory(clone, configFile),
      leaks: true,
    },
    {
      name: "fake key in a tracked file",
      scan: () => scanTree(cloneTree, configFile),
      leaks: true,
    },
    ...treeCases.map(([name, file, content, leaks], index): Expectation => {
      const dir = join(scratch, `case-${index}`);
      write(join(dir, file), `${content}\n`);
      return { name, scan: () => scanTree(dir, configFile), leaks };
    }),
  ];

  for (const { name, scan, leaks } of expectations) {
    const result = scan();
    if (result.leaksFound !== leaks) {
      throw new SecurityCheckError(
        `Secret scanner self-test failed: "${name}" should ${leaks ? "" : "not "}be reported.\n${result.output}`,
      );
    }
    console.log(`  self-test ok: ${name} -> ${leaks ? "reported" : "allowed"}`);
  }
}

function scanRepository(scratch: string): string[] {
  const failures: string[] = [];

  const history = scanHistory(repoDir, configFile);
  console.log(history.output);
  if (history.leaksFound) failures.push("git history");

  const tree = join(scratch, "tree");
  copyWorkingTree(repoDir, tree, workingTreeFiles(repoDir));
  const workingTree = scanTree(tree, configFile);
  console.log(workingTree.output);
  if (workingTree.leaksFound) failures.push("working tree (tracked and new files)");

  return failures;
}

function main(): number {
  readFileSync(configFile); // fail early and clearly if the config is missing
  console.log(`Secret scan with ${GITLEAKS_IMAGE}`);
  ensureDocker("The secret scan (gitleaks)");

  const scratch = createScratch(repoDir, "secrets");
  try {
    selfTest(scratch);
    const failures = scanRepository(scratch);
    if (failures.length > 0) {
      console.error(
        `\nSecret scan FAILED: gitleaks found secrets in the ${failures.join(" and ")} (values redacted above).` +
          "\nRemove the secret, rotate it, and rewrite history if it was committed. Keys belong in .env.local only.",
      );
      return 1;
    }
    console.log("Secret scan passed: no secrets in the git history or the working tree.");
    return 0;
  } finally {
    removeScratch(scratch);
  }
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(error instanceof SecurityCheckError ? `\n${error.message}` : error);
  process.exitCode = 1;
}
