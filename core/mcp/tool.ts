// One tool as the gateway serves it: name, English title and description, argument schema, and
// what it does for the actor of this request (bound when the toolset is built).
import type { Answer } from "./answers";
import type { JsonSchemaObject } from "./types";

export interface McpTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: JsonSchemaObject;
  /**
   * Changes no business data. Previews are read-only too (they store only the preview);
   * `apply` is the one tool that writes (6.3).
   */
  readonly readOnly: boolean;
  /** Validates its arguments itself (Zod) and answers a JSON object. */
  run(input: Readonly<Record<string, unknown>>): Promise<Answer>;
}
