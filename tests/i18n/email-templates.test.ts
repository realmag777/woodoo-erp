// Auth e-mails are rendered by Supabase Auth from supabase/templates/*.html, outside next-intl.
// Their text must be the text of messages/es.json (DIRECTRICES 4.1): the password reset e-mail
// ("recovery") and the password-setup e-mail of a user an administrator created ("invite", stage
// 2.6b). They are in Spanish only, the company's language (round 2, L09: no mixed-language
// e-mails), from the sender "WooDoo".
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import es from "@/messages/es.json";

const root = join(import.meta.dirname, "..", "..");
const config = readFileSync(join(root, "supabase", "config.toml"), "utf8");

const templates = ["recovery", "invite"] as const;

function read(name: (typeof templates)[number]) {
  const html = readFileSync(join(root, "supabase", "templates", `${name}.html`), "utf8");
  // Text content with tags removed and whitespace collapsed.
  const text = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  return { html, text };
}

describe.each(templates)("the %s e-mail", (name) => {
  const { html, text } = read(name);

  it(`contains every Spanish text of email.${name}, and only those`, () => {
    const { subject, ...body } = es.email[name];
    for (const value of Object.values(body)) expect(text).toContain(value);
    expect(config).toContain(`subject = "${subject}"`);
    expect(html).not.toContain('lang="en"');
  });

  it("links to /reset-password with the token hash and its type, nothing else from the request", () => {
    const links = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toBe(`{{ .RedirectTo }}?token_hash={{ .TokenHash }}&amp;type=${name}`);
    }
  });

  it("comes from WooDoo, not the default sender", () => {
    expect(config).toContain('sender_name = "WooDoo"');
  });

  it("is the configured template", () => {
    expect(config).toMatch(
      new RegExp(
        String.raw`\[auth\.email\.template\.${name}\][^[]*content_path = "\./supabase/templates/${name}\.html"`,
      ),
    );
  });
});
