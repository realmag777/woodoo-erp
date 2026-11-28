// When a failed webhook delivery is tried again (DIRECTRICES 10.5): 1 min, 5 min, 30 min, 2 h and
// 12 h after the failed attempt, then it is marked failed — six attempts in all. A manual "Retry"
// in the log gives a failed delivery one more attempt.

export const RETRY_DELAYS_SECONDS = [60, 300, 1_800, 7_200, 43_200] as const;

export type AfterFailure =
  { readonly status: "pending"; readonly retryInSeconds: number } | { readonly status: "failed" };

/** What follows a failed attempt, given how many attempts have been made (this one included). */
export function afterFailure(attempts: number): AfterFailure {
  const delay = RETRY_DELAYS_SECONDS[attempts - 1];
  return delay === undefined ? { status: "failed" } : { status: "pending", retryInSeconds: delay };
}
