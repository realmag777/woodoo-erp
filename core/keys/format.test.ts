import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

// Spy on timingSafeEqual to prove the secret compare is constant-time.
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

const crypto = await import("node:crypto");
const {
  ACCESS_KEY_PATTERN,
  KEY_SECRET_LENGTH,
  base62,
  generateKey,
  hashSecret,
  parseKey,
  randomPrefix,
  secretMatches,
} = await import("./format");

describe("base62", () => {
  it("pads to the requested length and fits 32 bytes in 43 characters", () => {
    expect(base62(new Uint8Array(32), 43)).toBe("0".repeat(43));
    expect(base62(new Uint8Array(32).fill(255), 43)).toHaveLength(43);
    expect(base62(Uint8Array.of(61), 2)).toBe("0z");
    expect(base62(Uint8Array.of(62), 2)).toBe("10");
  });
});

describe("generateKey / parseKey", () => {
  it.each(["mcp", "rest"] as const)("makes %s keys of the documented format", (type) => {
    const { plaintext, prefix, secretHash } = generateKey(type);

    expect(plaintext).toMatch(ACCESS_KEY_PATTERN);
    expect(plaintext.startsWith(`wd_${type}_${prefix}_`)).toBe(true);
    const parsed = parseKey(plaintext);
    expect(parsed).toMatchObject({ type, prefix });
    expect(parsed?.secret).toHaveLength(KEY_SECRET_LENGTH);
    expect(
      secretHash.equals(
        createHash("sha256")
          .update(parsed?.secret ?? "")
          .digest(),
      ),
    ).toBe(true);
  });

  it("makes different keys every time", () => {
    const keys = new Set(Array.from({ length: 100 }, () => generateKey("mcp").plaintext));
    const prefixes = new Set(Array.from({ length: 100 }, () => randomPrefix()));
    expect(keys.size).toBe(100);
    expect(prefixes.size).toBe(100);
    for (const prefix of prefixes) expect(prefix).toMatch(/^[0-9A-Za-z]{8}$/);
  });

  it("refuses anything that is not exactly a key", () => {
    const { plaintext } = generateKey("rest");
    for (const bad of [
      "",
      `${plaintext}x`,
      ` ${plaintext}`,
      plaintext.slice(0, -1),
      plaintext.replace("wd_rest_", "wd_ftp_"),
      plaintext.replace("wd_", "WD_"),
      plaintext.replace(/_[^_]+$/, `_${"!".repeat(43)}`),
    ]) {
      expect(parseKey(bad), bad).toBeNull();
    }
  });
});

describe("secretMatches", () => {
  it("compares the hash in constant time", () => {
    const hash = hashSecret("abc");
    vi.mocked(crypto.timingSafeEqual).mockClear();

    expect(secretMatches(hash, "abc")).toBe(true);
    expect(secretMatches(hash, "abd")).toBe(false);
    expect(crypto.timingSafeEqual).toHaveBeenCalledTimes(2);
  });

  it("is false for a stored value of another length", () => {
    expect(secretMatches(Buffer.alloc(16), "abc")).toBe(false);
  });
});
