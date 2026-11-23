// Docker helpers for the security checks. The command runner is injectable so the
// "Docker is not running" path is unit-tested without stopping Docker.
import { spawnSync } from "node:child_process";

export interface CommandResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export type CommandRunner = (command: string, args: string[]) => CommandResult;

export const runCommand: CommandRunner = (command, args) => {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    ...(result.error ? { error: result.error } : {}),
  };
};

export class SecurityCheckError extends Error {}

/** Throws a readable SecurityCheckError when the Docker CLI or daemon is not available. */
export function ensureDocker(purpose: string, run: CommandRunner = runCommand): void {
  const result = run("docker", ["info", "--format", "{{.ServerVersion}}"]);
  if (result.error && (result.error as NodeJS.ErrnoException).code === "ENOENT") {
    throw new SecurityCheckError(
      `Docker is not installed or not on PATH. ${purpose} runs in Docker; install Docker Desktop and try again.`,
    );
  }
  if (result.status !== 0 || result.stdout.trim() === "") {
    throw new SecurityCheckError(
      `Docker is not running. ${purpose} runs in Docker; start Docker Desktop, then run \`npm run security\` again.`,
    );
  }
}
