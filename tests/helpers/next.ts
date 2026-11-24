// Fakes for Next.js request APIs in unit tests of server actions and session code.
//
// next/navigation's redirect() ends the render by throwing; the fake throws a Redirect that
// tests can inspect. Use it with
//   vi.mock("next/navigation", async () => ({
//     redirect: (await import("@/tests/helpers/next")).fakeRedirect,
//   }));

export class Redirect extends Error {
  constructor(readonly to: string) {
    super(`redirect to ${to}`);
  }
}

export function fakeRedirect(to: string): never {
  throw new Redirect(to);
}

/** The target of the redirect `promise` ended with; fails when it did not redirect. */
export async function redirectOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(error instanceof Redirect)) throw new Error("expected a redirect", { cause: error });
  return error.to;
}
