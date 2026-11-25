// Result shapes of the user administration actions, shared by the server logic (view.ts) and the
// client components (no server code here). Every text is already localized.

export interface CreateUserState {
  readonly status: "idle" | "created" | "error";
  /** The new user's id (to open their page). */
  readonly userId?: string;
  /** Localized: the success notice, or a refusal for the whole form. */
  readonly message?: string;
  /** Localized problems by field: email, displayName, role, locale, access, password. */
  readonly fieldErrors?: Readonly<Record<string, readonly string[]>>;
  /** Changes on every answer, so the client reacts to each one. */
  readonly at?: number;
}

export interface UserActionState {
  readonly status: "done" | "error";
  readonly message: string;
  /** The operation to offer "Undo" for (deactivate, reactivate). */
  readonly operationId?: string | null;
}
