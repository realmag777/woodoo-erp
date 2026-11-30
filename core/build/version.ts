// The build's version, baked in by next.config.ts (`env`) and shown in the user menu: the short git
// commit and whether the working tree had uncommitted changes when it was built. Vercel builds
// without a .git folder but names the commit in VERCEL_GIT_COMMIT_SHA. Only next.config.ts imports
// this file (it runs git): the browser reads the baked values, never this module.
import { execFileSync } from "node:child_process";

/** Runs git with `args`; its output, or null when git is missing or fails. */
export type GitRunner = (args: readonly string[]) => string | null;

export interface BuildVersion {
  /** Short commit (7 characters); empty when unknown. */
  readonly commit: string;
  /** Uncommitted changes in the tree at build time. */
  readonly dirty: boolean;
}

const SHORT = 7;
const shaPattern = /^[0-9a-f]{7,40}$/i;

export const runGit: GitRunner = (args) => {
  try {
    return execFileSync("git", [...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 10_000,
      windowsHide: true,
    });
  } catch {
    return null;
  }
};

export function buildVersion(
  env: Readonly<Record<string, string | undefined>>,
  git: GitRunner = runGit,
): BuildVersion {
  const vercel = env.VERCEL_GIT_COMMIT_SHA?.trim() ?? "";
  if (shaPattern.test(vercel)) return { commit: vercel.slice(0, SHORT).toLowerCase(), dirty: false };
  const sha = git(["rev-parse", `--short=${SHORT}`, "HEAD"])?.trim() ?? "";
  if (!shaPattern.test(sha)) return { commit: "", dirty: false };
  const status = git(["status", "--porcelain"]);
  return { commit: sha.toLowerCase(), dirty: !!status && status.trim() !== "" };
}
