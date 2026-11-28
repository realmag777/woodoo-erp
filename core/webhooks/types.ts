// Shapes of the Webhooks settings page (DIRECTRICES 10.5), shared by the server and the browser.
// No server code here.

export const WEBHOOK_URL_MAX = 2000;

export type DeliveryStatus = "pending" | "delivered" | "failed";

export interface WebhookRowView {
  readonly id: string;
  readonly url: string;
  readonly events: readonly string[];
  readonly active: boolean;
  readonly created: string;
}

export interface DeliveryRowView {
  readonly id: string;
  readonly url: string;
  readonly event: string;
  readonly status: DeliveryStatus;
  readonly attempts: number;
  /** When it was last tried (formatted), or null. */
  readonly lastAttempt: string | null;
  /** The answer's status code, or null. */
  readonly code: number | null;
  /** What went wrong, in words, or null. */
  readonly error: string | null;
  readonly retryable: boolean;
}

export interface WebhooksPageData {
  readonly webhooks: readonly WebhookRowView[];
  readonly deliveries: readonly DeliveryRowView[];
  /** Events of the enabled modules (their technical names: what a receiver gets). */
  readonly events: readonly string[];
}

export type CreateWebhookState =
  | { readonly status: "created"; readonly secret: string }
  | { readonly status: "error"; readonly message: string; readonly field?: "url" | "events" };

export interface WebhookActionState {
  readonly status: "done" | "error";
  readonly message: string;
}
