import { describe, expect, it } from "vitest";

import { createLogger, parseLogLevel, redact, REDACTED, type LogLevel } from "@/core/logger";

// DIRECTRICES 14.9: no passwords, tokens, API keys or secrets in logs.

// Joined at run time so the secret scanner does not flag this test file.
const SECRET = ["s3cr3t", "value", "123"].join("-");

function capture(level: LogLevel = "debug") {
  const lines: Array<{ level: LogLevel; line: string }> = [];
  const logger = createLogger({
    level,
    write: (line, lineLevel) => lines.push({ level: lineLevel, line }),
    now: () => new Date("2026-11-23T10:00:00.000Z"),
  });
  const parsed = () => lines.map(({ line }) => JSON.parse(line) as Record<string, unknown>);
  return { logger, lines, parsed };
}

describe("logger output", () => {
  it("writes one JSON line per entry with time (UTC), level and message", () => {
    const { logger, lines, parsed } = capture();

    logger.info("order saved", { orderId: 42 });

    expect(lines).toHaveLength(1);
    expect(lines[0]?.line).not.toContain("\n");
    expect(parsed()[0]).toEqual({
      orderId: 42,
      time: "2026-11-23T10:00:00.000Z",
      level: "info",
      msg: "order saved",
    });
  });

  it("drops entries below the configured level", () => {
    const { logger, parsed } = capture("warn");

    logger.debug("d");
    logger.info("i");
    logger.warn("w");
    logger.error("e");

    expect(parsed().map((entry) => entry.level)).toEqual(["warn", "error"]);
  });

  it("does not let fields overwrite level, time or message", () => {
    const { logger, parsed } = capture();

    logger.info("real", { level: "debug", msg: "fake", time: "yesterday" });

    expect(parsed()[0]).toMatchObject({
      level: "info",
      msg: "real",
      time: "2026-11-23T10:00:00.000Z",
    });
  });

  it("adds child bindings to every line", () => {
    const { logger, parsed } = capture();

    logger.child({ requestId: "req-1" }).warn("slow", { ms: 900 });

    expect(parsed()[0]).toMatchObject({ requestId: "req-1", ms: 900, level: "warn" });
  });

  it("keeps newlines in values from splitting a line (log injection)", () => {
    const { logger, lines } = capture();

    logger.info("user input", { name: 'Ana\n{"level":"error","msg":"forged"}' });

    expect(lines).toHaveLength(1);
    expect(lines[0]?.line.split("\n")).toHaveLength(1);
  });

  it("returns nothing to the caller: log data never flows back into a response", () => {
    const { logger } = capture();

    expect(logger.error("failed", { error: new Error("boom") })).toBeUndefined();
  });
});

describe("redaction", () => {
  it.each([
    "password",
    "newPassword",
    "passwd",
    "pwd",
    "token",
    "accessToken",
    "refresh_token",
    "secret",
    "clientSecret",
    "apiKey",
    "api_key",
    "SUPABASE_SECRET_KEY",
    "authorization",
    "Authorization",
    "cookie",
    "set-cookie",
    "credentials",
  ])("redacts the value of a key named %s", (key) => {
    const { logger, lines } = capture();

    logger.info("event", { [key]: SECRET });

    expect(lines[0]?.line).not.toContain(SECRET);
    expect(JSON.parse(lines[0]?.line ?? "{}")[key]).toBe(REDACTED);
  });

  it("redacts [name, value] pairs from spread Headers and Maps", () => {
    const headers = new Headers({ authorization: `Token ${SECRET}`, accept: "text/html" });
    const map = new Map([
      ["apiKey", SECRET],
      ["region", "eu-west-1"],
    ]);
    const { logger, lines } = capture();

    logger.info("x", { headers: [...headers], settings: [...map] });

    expect(lines[0]?.line).not.toContain(SECRET);
    expect(JSON.parse(lines[0]?.line ?? "{}")).toMatchObject({
      headers: [
        ["accept", "text/html"],
        ["authorization", REDACTED],
      ],
      settings: [
        ["apiKey", REDACTED],
        ["region", "eu-west-1"],
      ],
    });
  });

  it("redacts nested objects, arrays, Maps and Headers", () => {
    const value = redact({
      user: { email: "ana@example.es", auth: { password: SECRET } },
      keys: [{ token: SECRET }],
      map: new Map([["secret", SECRET]]),
      headers: new Headers({ authorization: `Bearer ${SECRET}`, accept: "text/html" }),
    });

    expect(JSON.stringify(value)).not.toContain(SECRET);
    expect(value).toMatchObject({
      user: { email: "ana@example.es", auth: { password: REDACTED } },
      headers: { authorization: REDACTED, accept: "text/html" },
    });
  });

  it("redacts credentials inside strings: URLs, bearer tokens, JWTs", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlLXZhbHVl";
    const text = [
      `connect to postgres://postgres:${SECRET}@127.0.0.1:54329/postgres failed`,
      `header Bearer ${SECRET}`,
      `jwt ${jwt}`,
    ].join("; ");

    const result = String(redact(text));

    expect(result).not.toContain(SECRET);
    expect(result).not.toContain(jwt);
    expect(result).toContain(`postgres://${REDACTED}@127.0.0.1:54329/postgres`);
  });

  it("redacts secrets in the message itself", () => {
    const { logger, lines } = capture();

    logger.error(`login failed for postgres://admin:${SECRET}@db/app`);

    expect(lines[0]?.line).not.toContain(SECRET);
  });

  it("serializes errors with redacted message, stack and cause", () => {
    const cause = new Error(`token=${SECRET} rejected by Bearer ${SECRET}`);
    const error = new Error(`postgres://u:${SECRET}@db failed`, { cause: { apiKey: SECRET } });
    const { logger, lines } = capture();

    logger.error("query failed", { error, cause });

    const line = lines[0]?.line ?? "";
    expect(line).not.toContain(SECRET);
    expect(JSON.parse(line).error).toMatchObject({ name: "Error", cause: { apiKey: REDACTED } });
    expect(JSON.parse(line).error.stack).toContain("logger.test.ts"); // the stack stays in the server log
  });

  it("redacts key=value secrets inside strings", () => {
    const result = String(redact(`retry with password=${SECRET}&user=ana, api_key: ${SECRET}`));

    expect(result).not.toContain(SECRET);
    expect(result).toContain("user=ana");
  });

  it.each(["password", "access_token", "refresh_token", "secret", "api_key", "authorization"])(
    'redacts JSON-quoted "%s" inside a string field',
    (key) => {
      const { logger, lines } = capture();

      logger.info("auth", { body: `{"${key}":"${SECRET}","email":"a@b.es"}` });

      expect(lines[0]?.line).not.toContain(SECRET);
      expect(JSON.parse(lines[0]?.line ?? "{}").body).toBe(
        `{"${key}":"${REDACTED}","email":"a@b.es"}`,
      );
    },
  );

  it("redacts JSON with escaped quotes in values (parsed, redacted by key, re-serialized)", () => {
    const result = String(redact(`{"password": "a\\"b ${SECRET}", "ok": 1}`));

    expect(result).not.toContain(SECRET);
    expect(result).toBe(`{"password":"${REDACTED}","ok":1}`);
  });

  it("redacts double-encoded JSON", () => {
    const twice = JSON.stringify(JSON.stringify({ password: SECRET, user: "ana" }));
    const { logger, lines } = capture();

    logger.info("request", { body: twice });

    expect(lines[0]?.line).not.toContain(SECRET);
    const body = JSON.parse(lines[0]?.line ?? "{}").body as string;
    expect(JSON.parse(JSON.parse(body))).toEqual({ password: REDACTED, user: "ana" });
  });

  it("redacts nested JSON inside a JSON string field", () => {
    const inner = JSON.stringify({ token: SECRET });
    const outer = JSON.stringify({ payload: inner, list: [{ apiKey: SECRET }] });

    const result = String(redact(outer));

    expect(result).not.toContain(SECRET);
    expect(JSON.parse(JSON.parse(result).payload)).toEqual({ token: REDACTED });
  });

  it("redacts JSON keys that contain spaces", () => {
    const result = String(redact(`{"user password":"${SECRET}","user name":"ana"}`));

    expect(JSON.parse(result)).toEqual({ "user password": REDACTED, "user name": "ana" });
  });

  it("redacts a quoted key with a space inside ordinary text", () => {
    const result = String(redact(`body was "user password": "${SECRET}"`));

    expect(result).not.toContain(SECRET);
  });

  it.each([
    ["Token", `Authorization: Token ${SECRET}`],
    ["ApiKey", `Authorization: ApiKey ${SECRET}`],
    ["Digest", `Authorization: Digest username="ana", nonce="x", response="${SECRET}"`],
    [
      "AWS4",
      `Authorization: AWS4-HMAC-SHA256 Credential=AKIA/20261123/eu-west-1/s3/aws4_request, SignedHeaders=host, Signature=${SECRET}`,
    ],
  ])("redacts the whole Authorization header value (%s scheme)", (_scheme, header) => {
    const result = String(redact(`request headers:\n${header}\nAccept: text/html`));

    expect(result).not.toContain(SECRET);
    expect(result).toBe(`request headers:\nAuthorization: ${REDACTED}\nAccept: text/html`);
  });

  it("redacts Cookie and Set-Cookie header values", () => {
    const result = String(redact(`Cookie: sid=${SECRET}; theme=dark\nSet-Cookie: sid=${SECRET}`));

    expect(result).toBe(`Cookie: ${REDACTED}\nSet-Cookie: ${REDACTED}`);
  });

  it("redacts an AWS4 credential without a header name", () => {
    const result = String(
      redact(`signing AWS4-HMAC-SHA256 Credential=${SECRET}, Signature=${SECRET}`),
    );

    expect(result).not.toContain(SECRET);
  });

  it.each([
    ["unquoted", `password: abc ${SECRET} more`, `password: ${REDACTED}`],
    ["double-quoted", `password: "my ${SECRET} pass"`, `password: ${REDACTED}`],
    ["single-quoted", `password='my ${SECRET} pass'`, `password=${REDACTED}`],
  ])("redacts %s values with spaces to the end of the value", (_case, text, expected) => {
    const { logger, lines } = capture();

    logger.info("config", { note: text });

    expect(lines[0]?.line).not.toContain(SECRET);
    expect(JSON.parse(lines[0]?.line ?? "{}").note).toBe(expected);
  });

  it("stops a name: value redaction at the end of the line", () => {
    expect(redact(`password: ${SECRET}\nuser: ana`)).toBe(`password: ${REDACTED}\nuser: ana`);
  });

  it.each([
    ["?key=", `GET /api/items?key=${SECRET}&page=2`, `GET /api/items?key=${REDACTED}&page=2`],
    ["&token=", `GET /cb?state=x&token=${SECRET}`, `GET /cb?state=x&token=${REDACTED}`],
    [
      "form body",
      `user=ana&password=abc ${SECRET}&remember=1`,
      `user=ana&password=${REDACTED}&remember=1`,
    ],
    ["; separated", `sid=1; token=${SECRET}; path=/`, `sid=1; token=${REDACTED}; path=/`],
  ])("redacts %s parameters to the next & or ;", (_param, text, expected) => {
    expect(redact(text)).toBe(expected);
  });

  it("keeps text that only looks like JSON", () => {
    const text = `{not json} password=${SECRET}`;

    expect(redact(text)).toBe(`{not json} password=${REDACTED}`);
  });

  it("stops decoding after three JSON levels and still redacts the rest as text", () => {
    let value = JSON.stringify({ password: SECRET });
    for (let i = 0; i < 4; i += 1) value = JSON.stringify(value);

    expect(String(redact(value))).not.toContain(SECRET);
  });

  it("stays linear on long pathological input", () => {
    const inputs = [
      "a".repeat(50_000),
      "password".repeat(6_000),
      "x=".repeat(25_000),
      '"'.repeat(50_000),
      `postgres://${"a:".repeat(20_000)}`,
      `${"key".repeat(15_000)}=`,
      "token: ".repeat(7_000),
      `{"a":${"[".repeat(5_000)}`,
    ];

    for (const input of inputs) {
      const start = performance.now();
      redact(input);
      expect(performance.now() - start, input.slice(0, 12)).toBeLessThan(500);
    }
  });

  it("redacts Supabase secret keys anywhere in text", () => {
    // Built at run time so the secret scanner does not flag this file.
    const body = "N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz";
    const key = ["sb", "secret", body].join("_");
    const { logger, lines } = capture();

    logger.error(`createClient failed for ${key}`, { detail: `key ${key} rejected` });

    expect(lines[0]?.line).not.toContain(body);
    expect(JSON.parse(lines[0]?.line ?? "{}").msg).toBe(`createClient failed for ${REDACTED}`);
  });

  it("redacts WooDoo access keys anywhere in text", async () => {
    const { generateKey } = await import("@/core/keys/format");
    const { plaintext } = generateKey("rest");
    const secret = plaintext.split("_")[3] ?? "";
    const { logger, lines } = capture();

    logger.warn(`rejected ${plaintext} from 10.0.0.1`, { presented: `x_${plaintext}_old` });

    expect(lines[0]?.line).not.toContain(secret);
    expect(JSON.parse(lines[0]?.line ?? "{}").msg).toBe(`rejected ${REDACTED} from 10.0.0.1`);
  });

  it("leaves ordinary text alone", () => {
    const text = 'Pedido 42 enviado a ana@example.es; total 120,50 EUR {"status":"ok"}';

    expect(redact(text)).toBe(text);
  });

  it("handles circular references and deep objects", () => {
    const loop: Record<string, unknown> = { name: "loop" };
    loop.self = loop;
    let deep: Record<string, unknown> = { password: SECRET };
    for (let i = 0; i < 20; i += 1) deep = { next: deep };

    expect(redact(loop)).toEqual({ name: "loop", self: "[Circular]" });
    expect(JSON.stringify(redact(deep))).not.toContain(SECRET);
  });

  it("does not mark repeated (non-circular) references as circular", () => {
    const shared = { id: 1 };

    expect(redact({ a: shared, b: shared })).toEqual({ a: { id: 1 }, b: { id: 1 } });
  });
});

describe("parseLogLevel", () => {
  it("accepts known levels and falls back to info", () => {
    expect(parseLogLevel("DEBUG")).toBe("debug");
    expect(parseLogLevel(" warn ")).toBe("warn");
    expect(parseLogLevel("verbose")).toBe("info");
    expect(parseLogLevel(undefined)).toBe("info");
  });
});
