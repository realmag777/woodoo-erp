// Decides whether `npm audit --json` output blocks the checks (DIRECTRICES 14.8): every high or
// critical advisory must be listed in docs/security-exceptions.md with a reason and a review
// date that has not passed.

export interface Advisory {
  id: string;
  packageName: string;
  severity: "high" | "critical";
  title: string;
  url: string;
}

export interface AuditException {
  id: string;
  packageName: string;
  reason: string;
  reviewBy: string;
}

export interface AuditVerdict {
  blocking: Array<Advisory & { problem: string }>;
  accepted: Array<Advisory & { exception: AuditException }>;
  staleExceptions: AuditException[];
}

export class AuditInputError extends Error {}

const BLOCKING_SEVERITIES = new Set(["high", "critical"]);
const GHSA_ID = /GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}/i;
const EXACT_GHSA_ID = /^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const TABLE_START = "<!-- exceptions:start -->";
export const TABLE_END = "<!-- exceptions:end -->";

interface AuditReport {
  message?: string;
  error?: { summary?: string; detail?: string };
  vulnerabilities?: Record<string, { via?: unknown[] }>;
}

interface AuditVia {
  name?: unknown;
  title?: unknown;
  url?: unknown;
  severity?: unknown;
}

function parseReport(auditJson: string): AuditReport {
  try {
    return JSON.parse(auditJson) as AuditReport;
  } catch {
    throw new AuditInputError("npm audit did not return JSON.");
  }
}

/** High and critical advisories from `npm audit --json` (npm 7+ report format). */
export function blockingAdvisories(auditJson: string): Advisory[] {
  const report = parseReport(auditJson);
  if (report.error) {
    // npm puts the reason in different fields depending on the failure.
    const reason = report.error.summary || report.error.detail || report.message;
    throw new AuditInputError(`npm audit failed: ${reason || "unknown error"}`);
  }
  if (typeof report.vulnerabilities !== "object" || report.vulnerabilities === null) {
    throw new AuditInputError("npm audit output has no `vulnerabilities` object.");
  }

  const found = new Map<string, Advisory>();
  for (const [packageName, entry] of Object.entries(report.vulnerabilities)) {
    // `via` holds advisory objects for this package and names of vulnerable dependencies;
    // each advisory is reported once, on the package it belongs to.
    for (const via of entry.via ?? []) {
      if (typeof via !== "object" || via === null) continue;
      const { name, title, url, severity } = via as AuditVia;
      if (typeof severity !== "string" || !BLOCKING_SEVERITIES.has(severity)) continue;
      const link = typeof url === "string" ? url : "";
      const advisory: Advisory = {
        id: GHSA_ID.exec(link)?.[0]?.toUpperCase() ?? (link || "unknown advisory"),
        packageName: typeof name === "string" ? name : packageName,
        severity: severity as Advisory["severity"],
        title: typeof title === "string" ? title : "",
        url: link,
      };
      found.set(`${advisory.id}|${advisory.packageName}`, advisory);
    }
  }
  return [...found.values()];
}

function cells(row: string): string[] {
  return row
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim().replace(/^`|`$/g, ""));
}

function isValidDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return DATE.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export const MAX_REVIEW_DAYS = 90;

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Reads the exceptions table between TABLE_START and TABLE_END. Columns:
 * | Advisory (GHSA id) | Package | Reason | Review by (YYYY-MM-DD) |
 * `today` (YYYY-MM-DD, UTC) enforces the rule that a review date is at most 90 days ahead.
 */
export function parseExceptions(markdown: string, today: string): AuditException[] {
  const latestReview = addDays(today, MAX_REVIEW_DAYS);
  const start = markdown.indexOf(TABLE_START);
  const end = markdown.indexOf(TABLE_END);
  if (start === -1 || end < start) {
    throw new AuditInputError(`The table markers ${TABLE_START} / ${TABLE_END} are missing.`);
  }

  const rows = markdown
    .slice(start + TABLE_START.length, end)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|"));
  // The first row is the header, the second the |---| separator.
  return rows.slice(2).map((row, index) => {
    const [id = "", packageName = "", reason = "", reviewBy = ""] = cells(row);
    const where = `Exceptions row ${index + 1}`;
    if (!EXACT_GHSA_ID.test(id)) {
      throw new AuditInputError(`${where}: "${id}" is not a GHSA advisory id.`);
    }
    if (!packageName) throw new AuditInputError(`${where}: the package is empty.`);
    if (!reason) throw new AuditInputError(`${where}: the reason is empty.`);
    if (!isValidDate(reviewBy)) {
      throw new AuditInputError(`${where}: review date "${reviewBy}" is not YYYY-MM-DD.`);
    }
    if (reviewBy > latestReview) {
      throw new AuditInputError(
        `${where}: review date ${reviewBy} is more than ${MAX_REVIEW_DAYS} days ahead (latest ${latestReview}).`,
      );
    }
    return { id: id.toUpperCase(), packageName, reason, reviewBy };
  });
}

/** `today` is YYYY-MM-DD (UTC). An exception holds up to and including its review date. */
export function judgeAudit(
  advisories: Advisory[],
  exceptions: AuditException[],
  today: string,
): AuditVerdict {
  const verdict: AuditVerdict = { blocking: [], accepted: [], staleExceptions: [] };
  const used = new Set<AuditException>();

  for (const advisory of advisories) {
    const exception = exceptions.find(
      (entry) => entry.id === advisory.id && entry.packageName === advisory.packageName,
    );
    if (!exception) {
      verdict.blocking.push({ ...advisory, problem: "not listed in docs/security-exceptions.md" });
      continue;
    }
    used.add(exception);
    if (exception.reviewBy < today) {
      verdict.blocking.push({
        ...advisory,
        problem: `its exception expired on ${exception.reviewBy}`,
      });
    } else {
      verdict.accepted.push({ ...advisory, exception });
    }
  }
  verdict.staleExceptions = exceptions.filter((entry) => !used.has(entry));
  return verdict;
}
