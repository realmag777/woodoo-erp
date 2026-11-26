// Server logger: one JSON object per line, sensitive values redacted (DIRECTRICES 7.4, 14.9).
// Server code imports it through core/logger.ts (marked server-only); proxy.ts, which is not a
// React server bundle, imports this file directly. Never in the browser (e2e/client-bundle). Log lines go to the server's stdout/stderr and are never part of a
// response: errors shown to users are written separately, without stack traces or SQL (2.5).
//
// Primary rule: do not log raw request or response bodies or headers. Log ids and the few
// fields you need. Redaction is the safety net, not the plan.
//
// What redaction covers:
// - object keys that name a secret (password, token, secret, key, authorization, cookie, …),
//   at any depth, including Maps, Headers and Error causes;
// - strings that hold JSON (objects, arrays, or JSON-encoded strings, up to 3 nested encodings
//   and MAX_JSON_LENGTH characters): parsed, redacted by key the same way, re-serialized;
// - in other text: user:password@ in URLs, Bearer/Basic values, JWTs, Supabase secret keys,
//   WooDoo access keys, and the whole value after a sensitive name — to the end of the line
//   for "name: value" and headers, to the next & ; or newline for "name=value".
// Limits: deliberate obfuscation (string concatenation, base64, custom encodings) and secrets
// without a telling name or known format are not detected.
export const logLevels = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof logLevels)[number];

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  /** A logger that adds `bindings` to every line, e.g. a request id. */
  child(bindings: LogFields): Logger;
}

export interface LoggerOptions {
  level?: LogLevel;
  bindings?: LogFields;
  write?: (line: string, level: LogLevel) => void;
  now?: () => Date;
}

export const REDACTED = "[REDACTED]";

// Keys whose values are never logged.
const SENSITIVE_KEY =
  /pass(?:word|wd)?|pwd|token|secret|key|authorization|cookie|credential|signature/i;

const MAX_DEPTH = 8;
const MAX_JSON_LEVELS = 3;
const MAX_JSON_LENGTH = 100_000;

// A sensitive name, optionally quoted (also \"escaped\"), then ":" or "=". Names start only at a
// token start (lookbehind) and the lookahead checks the token for a sensitive word, so matching
// stays linear on long text (no ReDoS).
const NAME = String.raw`(?<![\w.-])\\?["']?(?=[\w.-]*?(?:${SENSITIVE_KEY.source}))[\w.-]+(?:\\?["'])?`;

// Known secret formats first, then whole values after a sensitive name.
const TEXT_RULES: Array<[RegExp, string]> = [
  [/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]*:[^\s/@]*@/gi, `$1${REDACTED}@`], // URLs
  [/\b(bearer|basic)\s+[\w~+/.=-]+/gi, `$1 ${REDACTED}`], // Authorization header values
  [/\beyJ[\w-]*\.[\w-]+\.[\w-]*/g, REDACTED], // JWTs
  [/\bsb_secret_[\w-]+/g, REDACTED], // Supabase secret keys
  [/wd_(?:mcp|rest)_[0-9A-Za-z_]{8,}/g, REDACTED], // WooDoo access keys (core/keys)
  // Headers and "name: value": everything to the end of the line.
  [new RegExp(String.raw`(${NAME}[ \t]*:[ \t]*)[^\r\n]+`, "gi"), `$1${REDACTED}`],
  // Query and form style "name=value": everything to the next & ; or line break.
  [new RegExp(String.raw`(${NAME}[ \t]*=[ \t]*)[^&;\r\n]+`, "gi"), `$1${REDACTED}`],
];

interface Context {
  ancestors: WeakSet<object>;
  jsonLevel: number;
}

function looksLikeJson(text: string): boolean {
  const first = text[0];
  return first === "{" || first === "[" || (first === '"' && text.endsWith('"'));
}

// A string holding JSON is redacted by key, like any object, and serialized again.
function redactJson(text: string, ctx: Context): string | undefined {
  const trimmed = text.trim();
  if (ctx.jsonLevel >= MAX_JSON_LEVELS || trimmed.length > MAX_JSON_LENGTH) return undefined;
  if (!looksLikeJson(trimmed)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  const inner: Context = { ancestors: new WeakSet(), jsonLevel: ctx.jsonLevel + 1 };
  return JSON.stringify(redactValue(parsed, 0, inner));
}

function redactText(text: string, ctx: Context): string {
  return (
    redactJson(text, ctx) ??
    TEXT_RULES.reduce(
      (result, [pattern, replacement]) => result.replace(pattern, replacement),
      text,
    )
  );
}

/** Returns a JSON-safe copy of `value` with sensitive keys and secrets in strings redacted. */
export function redact(value: unknown): unknown {
  return redactValue(value, 0, { ancestors: new WeakSet(), jsonLevel: 0 });
}

function redactValue(value: unknown, depth: number, ctx: Context): unknown {
  if (typeof value === "string") return redactText(value, ctx);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol") return undefined;
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  if (ctx.ancestors.has(value)) return "[Circular]";
  if (depth >= MAX_DEPTH) return "[Truncated]";

  ctx.ancestors.add(value);
  try {
    return redactObject(value, depth, ctx);
  } finally {
    ctx.ancestors.delete(value);
  }
}

function redactObject(value: object, depth: number, ctx: Context): unknown {
  const next = (child: unknown) => redactValue(child, depth + 1, ctx);

  if (value instanceof Error) {
    // Stack traces stay in the server log; they help debugging and never reach a client.
    return {
      name: value.name,
      message: redactText(value.message, ctx),
      ...(value.stack ? { stack: redactText(value.stack, ctx) } : {}),
      ...(value.cause !== undefined ? { cause: next(value.cause) } : {}),
    };
  }
  // A [name, value] pair, e.g. from [...headers] or [...map]: redact like an object key.
  if (Array.isArray(value) && value.length === 2 && typeof value[0] === "string") {
    if (SENSITIVE_KEY.test(value[0])) return [value[0], REDACTED];
  }
  if (Array.isArray(value)) return value.map(next);

  const entries =
    value instanceof Map || value instanceof Headers
      ? Array.from(value.entries(), ([key, child]) => [String(key), child] as const)
      : Object.entries(value);
  return Object.fromEntries(
    entries.map(([key, child]) => [key, SENSITIVE_KEY.test(key) ? REDACTED : next(child)]),
  );
}

export function parseLogLevel(value: string | undefined, fallback: LogLevel = "info"): LogLevel {
  return logLevels.find((level) => level === value?.trim().toLowerCase()) ?? fallback;
}

function writeToProcess(line: string, level: LogLevel): void {
  const stream = level === "warn" || level === "error" ? process.stderr : process.stdout;
  stream.write(`${line}\n`);
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const minimum = logLevels.indexOf(options.level ?? "info");
  const bindings = options.bindings ?? {};
  const write = options.write ?? writeToProcess;
  const now = options.now ?? (() => new Date());

  const log = (level: LogLevel, message: string, fields: LogFields = {}) => {
    if (logLevels.indexOf(level) < minimum) return;
    // Fixed keys go last so fields cannot overwrite them.
    const entry = {
      ...(redact({ ...bindings, ...fields }) as LogFields),
      time: now().toISOString(),
      level,
      msg: redact(message) as string,
    };
    write(JSON.stringify(entry), level);
  };

  return {
    debug: (message, fields) => log("debug", message, fields),
    info: (message, fields) => log("info", message, fields),
    warn: (message, fields) => log("warn", message, fields),
    error: (message, fields) => log("error", message, fields),
    child: (extra) => createLogger({ ...options, bindings: { ...bindings, ...extra } }),
  };
}

export const logger = createLogger({ level: parseLogLevel(process.env.LOG_LEVEL) });
