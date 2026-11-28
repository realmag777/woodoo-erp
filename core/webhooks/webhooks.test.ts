// Pure and local parts of the webhooks (DIRECTRICES 10.5, 14.4): the SSRF rules (addresses, URLs,
// a mock resolver for names that resolve to private addresses), the signature as a receiver
// checks it, the secret's encryption, the retry schedule, and the HTTP request against a local
// receiver — a 2xx, an error answer, a redirect to a private address (not followed), a timeout,
// a large answer — plus the delivery route's guard.
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../logger", () => {
  const logger = {
    warn: () => undefined,
    error: () => undefined,
    info: () => undefined,
    debug: () => undefined,
    child: () => logger,
  };
  return { logger };
});

import { handleDeliveryRequest, DELIVERY_HEADER_NAME } from "./http";
import { afterFailure, RETRY_DELAYS_SECONDS } from "./schedule";
import {
  decryptSecret,
  encryptionKey,
  encryptSecret,
  generateWebhookSecret,
  signatureHeader,
} from "./secret";
import { RESPONSE_MAX_BYTES, sendWebhook } from "./send";
import {
  isBlockedAddress,
  safeLookup,
  targetPolicy,
  urlProblem,
  vettedAddresses,
  type Resolver,
  type WebhookTargetPolicy,
} from "./ssrf";

/** A URL with a user and a password in it (built here, so no credential sits in the source). */
function withCredentials(url: string): string {
  const parsed = new URL(url);
  parsed.username = "user";
  parsed.password = parsed.hostname.slice(0, 4);
  return parsed.toString();
}

const open: WebhookTargetPolicy = { allowHosts: [] };

describe("SSRF rules", () => {
  it.each([
    "127.0.0.1",
    "127.10.0.1",
    "10.0.0.1",
    "172.16.5.4",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "ff02::1",
    "::ffff:10.0.0.1",
    "::ffff:a9fe:a9fe",
    "64:ff9b::7f00:1",
    "::7f00:1",
    "::10.0.0.1",
    "::a9fe:a9fe",
    "2002:7f00:1::",
    "2002:a9fe:a9fe::1",
    "2002:808:808::1",
    "not-an-ip",
  ])("blocks %s", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "2001:4860:4860::8888", "::ffff:8.8.8.8"])(
    "allows %s",
    (address) => {
      expect(isBlockedAddress(address)).toBe(false);
    },
  );

  it.each([
    ["http://example.com/hook", "not_https"],
    ["https://127.0.0.1/hook", "blocked_address"],
    ["https://localhost/hook", "blocked_address"],
    ["https://app.localhost/hook", "blocked_address"],
    ["https://169.254.169.254/latest/meta-data", "blocked_address"],
    ["https://10.0.0.1/", "blocked_address"],
    ["https://[::1]/", "blocked_address"],
    ["https://[fd00::1]/", "blocked_address"],
    [withCredentials("https://example.com/"), "credentials"],
    ["ftp://example.com/", "not_https"],
    ["nonsense", "invalid"],
    ["https://example.com/hook", null],
  ])("judges %s as %s", (url, problem) => {
    expect(urlProblem(url, open)).toBe(problem);
  });

  it("honours WEBHOOK_ALLOW_HOSTS outside production only, for the exact host and port", () => {
    const env = { WEBHOOK_ALLOW_HOSTS: "127.0.0.1:3390, Example.test:8443" };
    const dev = targetPolicy({ ...env, NODE_ENV: "development" });
    expect(dev.allowHosts).toEqual(["127.0.0.1:3390", "example.test:8443"]);
    expect(urlProblem("http://127.0.0.1:3390/hook", dev)).toBeNull();
    expect(urlProblem("http://127.0.0.1:3391/hook", dev)).toBe("not_https");
    expect(urlProblem("https://127.0.0.1:443/", dev)).toBe("blocked_address");
    const prod = targetPolicy({ ...env, NODE_ENV: "production" });
    expect(prod.allowHosts).toEqual([]);
    expect(urlProblem("http://127.0.0.1:3390/hook", prod)).toBe("not_https");
  });

  it("refuses a name that resolves to a private address (mock resolver), all addresses checked", async () => {
    const resolver: Resolver = async (host) =>
      host === "internal.example.com"
        ? [{ address: "10.1.2.3", family: 4 }]
        : host === "mixed.example.com"
          ? [
              { address: "93.184.216.34", family: 4 },
              { address: "192.168.0.7", family: 4 },
            ]
          : [{ address: "93.184.216.34", family: 4 }];
    await expect(vettedAddresses("internal.example.com", false, resolver)).rejects.toMatchObject({
      code: "blocked_address",
    });
    await expect(vettedAddresses("mixed.example.com", false, resolver)).rejects.toMatchObject({
      code: "blocked_address",
    });
    await expect(vettedAddresses("example.com", false, resolver)).resolves.toHaveLength(1);
    // Allow-listed: any address.
    await expect(vettedAddresses("internal.example.com", true, resolver)).resolves.toHaveLength(1);
    await expect(vettedAddresses("nothing.example.com", false, async () => [])).rejects.toThrow();

    // The agent's lookup hands the socket the checked address, or the refusal.
    const lookup = safeLookup(false, resolver);
    const answer = await new Promise<unknown[]>((resolve) =>
      lookup("example.com", {}, (...args) => resolve(args)),
    );
    expect(answer).toEqual([null, "93.184.216.34", 4]);
    const refused = await new Promise<unknown[]>((resolve) =>
      lookup("internal.example.com", { all: true }, (...args) => resolve(args)),
    );
    expect(refused[0]).toMatchObject({ code: "blocked_address" });
  });
});

describe("secrets and signatures", () => {
  const key = encryptionKey("k".repeat(40));

  it("makes random secrets and keeps them encrypted, readable only with the key", () => {
    const secret = generateWebhookSecret();
    expect(secret).toMatch(/^whsec_[0-9A-Za-z]{43}$/);
    expect(generateWebhookSecret()).not.toBe(secret);
    const stored = encryptSecret(secret, key);
    expect(stored.toString("utf8")).not.toContain(secret);
    expect(decryptSecret(stored, key)).toBe(secret);
    expect(() => decryptSecret(stored, encryptionKey("x".repeat(40)))).toThrow();
    const tampered = Buffer.from(stored);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] as number) ^ 1;
    expect(() => decryptSecret(tampered, key)).toThrow();
    expect(() => encryptionKey("short")).toThrow(/WEBHOOK_SECRET_KEY/);
    expect(() => encryptionKey("")).toThrow(/WEBHOOK_SECRET_KEY/);
  });

  it("signs t=<timestamp>,v1=<hex HMAC-SHA256 of `t.body`>, as the README tells receivers", () => {
    const secret = "whsec_test";
    const body = '{"event":"sales.order.confirmed"}';
    const header = signatureHeader(secret, 1_764_000_000, body);
    // The receiver's side, written from the documented algorithm.
    const [t, v1] = header.split(",").map((part) => part.split("=")[1]) as [string, string];
    expect(t).toBe("1764000000");
    const expected = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
    expect(timingSafeEqual(Buffer.from(v1, "hex"), Buffer.from(expected, "hex"))).toBe(true);
    expect(signatureHeader(secret, 1_764_000_000, `${body} `)).not.toBe(header);
  });
});

describe("retry schedule", () => {
  it("retries after 1 min, 5 min, 30 min, 2 h and 12 h, then fails", () => {
    expect(RETRY_DELAYS_SECONDS).toEqual([60, 300, 1800, 7200, 43200]);
    expect([1, 2, 3, 4, 5].map((attempts) => afterFailure(attempts))).toEqual(
      RETRY_DELAYS_SECONDS.map((seconds) => ({ status: "pending", retryInSeconds: seconds })),
    );
    expect(afterFailure(6)).toEqual({ status: "failed" });
    expect(afterFailure(9)).toEqual({ status: "failed" });
  });
});

describe("sending", () => {
  let server: Server;
  let base = "";
  let policy: WebhookTargetPolicy = open;
  const seen: { path: string; headers: Record<string, unknown> }[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      seen.push({ path: request.url ?? "", headers: request.headers });
      request.resume();
      if (request.url === "/ok") response.writeHead(204).end();
      else if (request.url === "/fail") response.writeHead(500).end("no");
      else if (request.url === "/redirect") {
        response.writeHead(302, { Location: "http://10.0.0.1/steal" }).end();
      } else if (request.url === "/big") {
        response.writeHead(200);
        response.write(Buffer.alloc(RESPONSE_MAX_BYTES * 3, 97));
        // Never ends: the cap stops reading.
      }
      // "/slow": never answers.
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;
    policy = { allowHosts: [`127.0.0.1:${port}`] };
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const send = (path: string, timeoutMs?: number) =>
    sendWebhook(
      `${base}${path}`,
      "{}",
      { "X-Test": "1" },
      {
        policy,
        ...(timeoutMs ? { timeoutMs } : {}),
      },
    );

  it("delivers on a 2xx with the headers given", async () => {
    const result = await send("/ok");
    expect(result).toMatchObject({ ok: true, status: 204, error: null });
    expect(seen.at(-1)?.headers["x-test"]).toBe("1");
  });

  it("fails on an error answer, a redirect (never followed), a timeout", async () => {
    expect(await send("/fail")).toMatchObject({ ok: false, status: 500, error: "http_error" });
    const before = seen.length;
    expect(await send("/redirect")).toMatchObject({
      ok: false,
      status: 302,
      error: "redirect_not_followed",
    });
    // One request only: the private address of the Location header was never asked.
    expect(seen.length).toBe(before + 1);
    expect(await send("/slow", 200)).toMatchObject({ ok: false, status: null, error: "timeout" });
  });

  it("reads at most 64 KB of an answer", async () => {
    const result = await send("/big", 3000);
    expect(result).toMatchObject({ ok: true, status: 200 });
  });

  it("refuses before connecting when the URL or the resolved address is not allowed", async () => {
    expect(await sendWebhook("https://10.0.0.1/", "{}", {}, { policy: open })).toMatchObject({
      error: "blocked_address",
    });
    expect(await sendWebhook(`${base}/ok`, "{}", {}, { policy: open })).toMatchObject({
      error: "not_https",
    });
    const rebinding: Resolver = async () => [{ address: "169.254.169.254", family: 4 }];
    expect(
      await sendWebhook(
        "https://metadata.example.com/",
        "{}",
        {},
        {
          policy: open,
          resolver: rebinding,
        },
      ),
    ).toMatchObject({ ok: false, error: "blocked_address" });
  });
});

describe("delivery route", () => {
  const expected = "d".repeat(40);
  const call = (headers: Record<string, string>, method = "POST") =>
    handleDeliveryRequest(
      new Request("http://127.0.0.1:3300/api/internal/webhooks/deliver", { method, headers }),
      {},
      expected,
    );

  it("is off without its secret and refuses a missing or wrong header", async () => {
    const off = await handleDeliveryRequest(
      new Request("http://x/api/internal/webhooks/deliver", { method: "POST" }),
      {},
      "",
    );
    expect(off.status).toBe(503);
    expect((await call({})).status).toBe(401);
    expect((await call({ [DELIVERY_HEADER_NAME]: "e".repeat(40) })).status).toBe(401);
    expect((await call({ [DELIVERY_HEADER_NAME]: "short" })).status).toBe(401);
    expect((await call({}, "GET")).status).toBe(405);
  });
});
