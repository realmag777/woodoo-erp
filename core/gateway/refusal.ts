// A refusal a gateway service reports to its API client (MCP tool error, REST error): a stable
// code and an English message, optionally per-field issues. Never SQL or a stack trace (2.5).
export class ToolRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly issues?: readonly { readonly field: string; readonly message: string }[],
  ) {
    super(message);
  }
}
