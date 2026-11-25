// Result shapes of the Settings actions, shared by the server logic (view.ts) and the client
// components (no server code here).

/** The answer to a save of a list (tax rates, invoice series) or of the logo. */
export interface SettingsSaveState {
  readonly status: "idle" | "saved" | "unchanged" | "error";
  /** The operation to offer "Undo" for. */
  readonly operationId?: string | null;
  /** Localized: a refusal for the whole form. */
  readonly message?: string;
  /**
   * Localized problems by path: `tax_rates.0.rate_bp`, `invoice_series.1.code`, or the list
   * itself (`tax_rates`).
   */
  readonly issues?: Readonly<Record<string, readonly string[]>>;
  /** Changes on every completed save, so the client reacts to each one. */
  readonly savedAt?: number;
  /** The stored data changed meanwhile: the page reloads it (invoice series). */
  readonly reload?: boolean;
}
