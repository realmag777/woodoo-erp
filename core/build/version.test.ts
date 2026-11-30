import { describe, expect, it } from "vitest";

import { buildVersion, runGit, type GitRunner } from "./version";

const git =
  (answers: Record<string, string | null>): GitRunner =>
  (args) =>
    answers[args[0] ?? ""] ?? null;

describe("buildVersion", () => {
  it("prefers the commit Vercel names, shortened", () => {
    const version = buildVersion(
      { VERCEL_GIT_COMMIT_SHA: "8C81F02AB34CD56EF7890123456789ABCDEF0123" },
      () => {
        throw new Error("git must not run");
      },
    );
    expect(version).toEqual({ commit: "8c81f02", dirty: false });
  });

  it("reads the short commit and a clean tree from git", () => {
    expect(buildVersion({}, git({ "rev-parse": "8c81f02\n", status: "" }))).toEqual({
      commit: "8c81f02",
      dirty: false,
    });
  });

  it("marks a tree with uncommitted changes as dirty", () => {
    expect(
      buildVersion({}, git({ "rev-parse": "8c81f02\n", status: " M README.md\n" })),
    ).toEqual({ commit: "8c81f02", dirty: true });
  });

  it("gives an empty commit when git is missing or answers something else", () => {
    expect(buildVersion({ VERCEL_GIT_COMMIT_SHA: "" }, git({}))).toEqual({
      commit: "",
      dirty: false,
    });
    expect(buildVersion({}, git({ "rev-parse": "fatal: not a git repository" }))).toEqual({
      commit: "",
      dirty: false,
    });
  });
});

describe("runGit", () => {
  it("returns null when git fails instead of throwing", () => {
    expect(runGit(["no-such-git-command-woodoo"])).toBeNull();
  });

  it("returns git's output, or null where git is not installed", () => {
    const output = runGit(["--version"]);
    expect(output === null || output.startsWith("git version")).toBe(true);
  });
});
