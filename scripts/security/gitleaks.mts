// gitleaks through its official Docker image (DIRECTRICES 14.8): nothing installed on the host.
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";

import { runCommand, type CommandRunner } from "./docker.mts";

export const GITLEAKS_IMAGE = "zricethezav/gitleaks:v8.30.1";

// --redact keeps secret values out of the output (14.9); --ignore-gitleaks-allow disables
// inline "gitleaks:allow" comments, so the only allow-list is the by-path one in .gitleaks.toml.
const SCAN_FLAGS = "--no-banner --no-color --redact --ignore-gitleaks-allow --verbose";

export interface ScanResult {
  leaksFound: boolean;
  output: string;
}

function bind(source: string, target: string): string[] {
  return ["--mount", `type=bind,source=${resolve(source)},target=${target},readonly`];
}

function runGitleaks(mounts: string[], script: string, run: CommandRunner): ScanResult {
  const result = run("docker", [
    "run",
    "--rm",
    "--network",
    "none",
    ...mounts,
    "--entrypoint",
    "sh",
    GITLEAKS_IMAGE,
    "-c",
    `set -e; ${script}`,
  ]);
  const output = `${result.stdout}${result.stderr}`.trim();
  // gitleaks exits 1 on leaks; anything else non-zero is a failure of the scan itself.
  if (result.status === 0 || result.status === 1)
    return { leaksFound: result.status === 1, output };
  throw new Error(`gitleaks did not run (exit ${result.status}):\n${output}`);
}

/** Scans every commit reachable in the repository at `repoDir`. */
export function scanHistory(
  repoDir: string,
  configFile: string,
  run: CommandRunner = runCommand,
): ScanResult {
  // Reading history from a bind mount is very slow on Docker Desktop, so scan a copy of .git.
  return runGitleaks(
    [...bind(join(repoDir, ".git"), "/src/.git"), ...bind(configFile, "/config/gitleaks.toml")],
    "mkdir -p /tmp/repo && cp -r /src/.git /tmp/repo/.git" +
      " && git config --global --add safe.directory /tmp/repo" +
      ` && exec gitleaks git /tmp/repo --config /config/gitleaks.toml ${SCAN_FLAGS}`,
    run,
  );
}

/**
 * Scans the files in `treeDir` (a copy of the working tree, see copyWorkingTree). It runs from
 * inside the tree so reported paths are repo-relative, as in the history scan.
 */
export function scanTree(
  treeDir: string,
  configFile: string,
  run: CommandRunner = runCommand,
): ScanResult {
  return runGitleaks(
    [...bind(treeDir, "/tree"), ...bind(configFile, "/config/gitleaks.toml")],
    `cd /tree && exec gitleaks dir . --config /config/gitleaks.toml ${SCAN_FLAGS}`,
    run,
  );
}

/** Files git would commit: tracked plus untracked, minus .gitignore'd (.env.local, node_modules). */
export function workingTreeFiles(repoDir: string, run: CommandRunner = runCommand): string[] {
  const result = run("git", [
    "-C",
    repoDir,
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
  ]);
  if (result.status !== 0) throw new Error(`git ls-files failed:\n${result.stderr}`);
  return [...new Set(result.stdout.split("\0").filter(Boolean))];
}

/** Copies the working-tree files of `repoDir` into `destDir`; files deleted on disk are skipped. */
export function copyWorkingTree(repoDir: string, destDir: string, files: string[]): void {
  for (const file of files) {
    const target = join(destDir, file);
    mkdirSync(dirname(target), { recursive: true });
    try {
      copyFileSync(join(repoDir, file), target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

/** A fresh, git-ignored scratch directory inside the project; remove it with removeScratch. */
export function createScratch(repoDir: string, label: string): string {
  const dir = join(repoDir, ".tmp", `${label}-${randomBytes(4).toString("hex")}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function removeScratch(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}
