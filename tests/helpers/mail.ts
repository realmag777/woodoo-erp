// Reads the e-mails the local Supabase Auth sends (Mailpit, supabase/config.toml [local_smtp]) in
// integration tests. Mailpit runs next to the Auth server: same host as SUPABASE_URL (the Linux
// run points it at host.docker.internal), port 54324.

function mailpitUrl(): string {
  const base = new URL(process.env.SUPABASE_URL ?? "http://127.0.0.1:54321");
  base.port = "54324";
  base.pathname = "";
  return base.origin;
}

async function json<T>(path: string): Promise<T> {
  const response = await fetch(`${mailpitUrl()}${path}`);
  if (!response.ok) throw new Error(`Mailpit ${path}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The subject and HTML of the newest message to `email`, waiting up to 15 s for it. */
export async function latestMail(email: string): Promise<{ subject: string; html: string }> {
  const query = encodeURIComponent(`to:"${email}"`);
  for (let attempt = 0; attempt < 30; attempt++) {
    const { messages } = await json<{ messages: { ID: string; Subject: string }[] }>(
      `/api/v1/search?query=${query}`,
    );
    const newest = messages[0];
    if (newest) {
      const message = await json<{ HTML: string; Subject: string }>(`/api/v1/message/${newest.ID}`);
      return { subject: message.Subject, html: message.HTML };
    }
    await sleep(500);
  }
  throw new Error("no e-mail arrived");
}

/** The first link of an e-mail's HTML that contains `fragment`, with entities decoded. */
export function linkIn(html: string, fragment: string): URL {
  const href = [...html.matchAll(/href="([^"]+)"/g)]
    .map((match) => (match[1] ?? "").replaceAll("&amp;", "&"))
    .find((url) => url.includes(fragment));
  if (!href) throw new Error(`no link with ${fragment} in the e-mail`);
  return new URL(href);
}
