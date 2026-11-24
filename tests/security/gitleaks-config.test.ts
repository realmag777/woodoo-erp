import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { ACCESS_KEY_PATTERN, accessKeyTypes, generateKey } from "@/core/keys/format";
import {
  ACCESS_KEY_REGEX,
  renderGitleaksConfig,
  SECRET_NAME,
  SECRET_NAME_NO_BARE_KEY,
} from "@/scripts/security/gitleaks-config.mts";

// The secret-name regex is plain RE2 syntax, which JavaScript reads the same way, so the name
// list is unit-tested here; `npm run security` runs the full rules in gitleaks (self-test).

const isSecretName = (name: string) => new RegExp(`^${SECRET_NAME}$`).test(name);

describe(".gitleaks.toml", () => {
  it("is up to date with scripts/security/gitleaks-config.mts", () => {
    const file = readFileSync(new URL("../../.gitleaks.toml", import.meta.url), "utf8");

    expect(file.replace(/\r\n/g, "\n")).toBe(renderGitleaksConfig());
  });
});

describe("secret names", () => {
  it.each([
    "password",
    "passwd",
    "passphrase",
    "pass",
    "pwd",
    "pw",
    "secret",
    "secrets",
    "token",
    "tokens",
    "credential",
    "credentials",
    "dbPassword",
    "dbPass",
    "userPw",
    "smtpPass",
    "DB_PASS",
    "SMTP_PASS",
    "SMTP_PASSWORD",
    "db_password",
    "smtp-pass",
    "db.password",
    "config.smtp.pass",
    "passwordHash",
    "PASSWORD_FILE",
    "webhookSecret",
    "jwt-secret",
    "accessToken",
    "API_TOKEN",
    "refresh_token",
    "clientCredentials",
    "apiKey",
    "api_key",
    "api-key",
    "API_KEY",
    "openAIApiKey",
    "secretKey",
    "privateKey",
    "accessKey",
    "serviceKey",
    "serviceRoleKey",
    "supabaseServiceRoleKey",
    "SERVICE_ROLE_KEY",
    "service_role_key",
    "authKey",
    "signingKey",
    "encryptionKey",
    "masterKey",
    "clientKey",
    "webhookKey",
    "key",
    "Key",
    "KEY",
  ])("%s is a secret name", (name) => {
    expect(isSecretName(name)).toBe(true);
  });

  it.each([
    "passed",
    "passive",
    "bypass",
    "byPassed",
    "compass",
    "passenger",
    "passport",
    "PASSENGER",
    "sortKey",
    "cacheKey",
    "groupKey",
    "primaryKey",
    "publishableKey",
    "PUBLISHABLE_KEY",
    "keyboard",
    "keyboardLayout",
    "monkey",
    "keys",
    "tokenizer",
    "secretary",
    "pwa",
    "PWA_ENABLED",
    "region",
    "email",
  ])("%s is not a secret name", (name) => {
    expect(isSecretName(name)).toBe(false);
  });

  it("leaves a bare key out of the quoted-literal rule (React keys, header names)", () => {
    expect(new RegExp(`^${SECRET_NAME_NO_BARE_KEY}$`).test("key")).toBe(false);
    expect(new RegExp(`^${SECRET_NAME_NO_BARE_KEY}$`).test("apiKey")).toBe(true);
  });
});

describe("access key rule", () => {
  const rule = new RegExp(ACCESS_KEY_REGEX);

  it("is part of the generated config", () => {
    expect(renderGitleaksConfig()).toContain(`regex = '''${ACCESS_KEY_REGEX}'''`);
    expect(renderGitleaksConfig()).toContain('id = "woodoo-access-key"');
  });

  it.each(accessKeyTypes)("reports generated %s keys", (type) => {
    for (let i = 0; i < 50; i++) expect(rule.test(generateKey(type).plaintext)).toBe(true);
  });

  it("matches the same shape as the key parser", () => {
    expect(ACCESS_KEY_PATTERN.source).toContain("[0-9A-Za-z]{8}");
    expect(ACCESS_KEY_PATTERN.source).toContain("[0-9A-Za-z]{43}");
  });

  it("reports a key glued to other text on both sides", () => {
    const { plaintext } = generateKey("mcp");
    expect(rule.test(`x_${plaintext}_backup2`)).toBe(true);
    expect(rule.test(`id${plaintext}A9`)).toBe(true);
  });

  it("does not report other wd_ words", () => {
    expect(rule.test("wd_mcp_tools")).toBe(false);
    expect(rule.test("wd_rest_short_abc")).toBe(false);
  });
});
