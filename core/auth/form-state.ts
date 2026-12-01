// The state an auth form shows after a submission (useActionState). Shared by the server flows
// and the client forms, so it holds no logic.
import type { Messages } from "@/messages";

import type { FieldErrors } from "./schemas";

export type AuthErrorKey = keyof Messages["auth"]["errors"];

export interface AuthFormState {
  readonly status: "idle" | "error" | "sent";
  readonly formError?: AuthErrorKey;
  readonly fieldErrors?: FieldErrors;
  /** The e-mail as typed, so the field keeps it after an error. Passwords are never echoed. */
  readonly email?: string;
  /**
   * Sign-in answers so far: the cleared password field starts fresh after each one, without the
   * "Escribe tu contraseña" of an empty field next to the real error (round 2, L10).
   */
  readonly attempt?: number;
}

export const initialFormState: AuthFormState = { status: "idle" };
