// One webhook request (DIRECTRICES 10.5, 14.4): POST of a JSON body through node's http(s) with
// the SSRF-checking `lookup` (ssrf.ts), 5 s for the whole exchange, at most 64 KB of the answer
// read, redirects never followed (a 3xx is a failed delivery). Answers what happened in a short
// code the delivery log shows; never throws.
import http from "node:http";
import https from "node:https";

import {
  isAllowListed,
  safeLookup,
  systemResolver,
  urlProblem,
  type Resolver,
  type WebhookTargetPolicy,
} from "./ssrf";

export const SEND_TIMEOUT_MS = 5_000;
export const RESPONSE_MAX_BYTES = 64 * 1024;

export type SendError =
  | "invalid"
  | "not_https"
  | "credentials"
  | "blocked_address"
  | "timeout"
  | "connection_failed"
  | "redirect_not_followed"
  | "http_error"
  | "secret_unreadable";

export interface SendResult {
  readonly ok: boolean;
  readonly status: number | null;
  readonly ms: number;
  readonly error: SendError | null;
}

export interface SendOptions {
  readonly policy: WebhookTargetPolicy;
  readonly resolver?: Resolver;
  readonly timeoutMs?: number;
}

export function sendWebhook(
  target: string,
  body: string,
  headers: Readonly<Record<string, string>>,
  options: SendOptions,
): Promise<SendResult> {
  const started = Date.now();
  const done = (status: number | null, error: SendError | null): SendResult => ({
    ok: error === null,
    status,
    ms: Date.now() - started,
    error,
  });
  const problem = urlProblem(target, options.policy);
  if (problem) return Promise.resolve(done(null, problem));
  const url = new URL(target);
  const client = url.protocol === "https:" ? https : http;
  const timeout = options.timeoutMs ?? SEND_TIMEOUT_MS;

  return new Promise<SendResult>((resolve) => {
    let settled = false;
    const finish = (result: SendResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request.destroy();
      resolve(result);
    };
    const request = client.request(
      url,
      {
        method: "POST",
        headers: { ...headers, "Content-Length": String(Buffer.byteLength(body, "utf8")) },
        lookup: safeLookup(
          isAllowListed(url, options.policy),
          options.resolver ?? systemResolver,
        ) as never,
        agent: false,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        let read = 0;
        response.on("data", (chunk: Buffer) => {
          read += chunk.length;
          // The answer is not needed beyond its status: stop reading past the cap.
          if (read >= RESPONSE_MAX_BYTES) finish(classify(status));
        });
        response.on("end", () => finish(classify(status)));
        response.on("error", () => finish(classify(status)));
      },
    );
    const classify = (status: number) =>
      status >= 200 && status < 300
        ? done(status, null)
        : done(status, status >= 300 && status < 400 ? "redirect_not_followed" : "http_error");
    const timer = setTimeout(() => finish(done(null, "timeout")), timeout);
    request.on("error", (error: NodeJS.ErrnoException) =>
      finish(
        done(null, error.code === "blocked_address" ? "blocked_address" : "connection_failed"),
      ),
    );
    request.end(body);
  });
}
