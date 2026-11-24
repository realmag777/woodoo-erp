// Reads the e-mails the local Supabase Auth sends (Mailpit, supabase/config.toml [local_smtp]).
import { expect } from "@playwright/test";

import { mailpitUrl } from "./env";

interface Summary {
  ID: string;
  Created: string;
}

async function json<T>(path: string): Promise<T> {
  const response = await fetch(`${mailpitUrl}${path}`);
  if (!response.ok) throw new Error(`Mailpit ${path}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

/** The HTML of the newest message to `email`, waiting up to 20 s for it to arrive. */
export async function latestMailTo(email: string): Promise<string> {
  let html = "";
  await expect
    .poll(
      async () => {
        const query = encodeURIComponent(`to:"${email}"`);
        const { messages } = await json<{ messages: Summary[] }>(`/api/v1/search?query=${query}`);
        const newest = messages[0];
        if (!newest) return false;
        html = (await json<{ HTML: string }>(`/api/v1/message/${newest.ID}`)).HTML;
        return true;
      },
      { timeout: 20_000, intervals: [250, 500, 1000] },
    )
    .toBe(true);
  return html;
}

/** The first link in an e-mail's HTML that contains `fragment`. */
export function linkIn(html: string, fragment: string): string {
  const href = [...html.matchAll(/href="([^"]+)"/g)]
    .map((match) => (match[1] ?? "").replaceAll("&amp;", "&"))
    .find((url) => url.includes(fragment));
  if (!href) throw new Error(`no link with ${fragment} in the e-mail`);
  return href;
}
