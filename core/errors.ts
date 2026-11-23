// Typed core errors. `code` is stable and meant for code; `messageKey` is an i18n key from
// messages/*.json (DIRECTRICES 4.1) whose placeholders are filled from `params`. The plain
// `message` repeats key and params so a server log line says what happened without a lookup.

export type ErrorParams = Readonly<Record<string, string | number | readonly string[]>>;

export class CoreError<Code extends string = string> extends Error {
  readonly code: Code;
  readonly messageKey: string;
  readonly params: ErrorParams;

  constructor(code: Code, messageKey: string, params: ErrorParams = {}, options?: ErrorOptions) {
    super(`${messageKey} ${JSON.stringify(params)}`, options);
    this.name = new.target.name;
    this.code = code;
    this.messageKey = messageKey;
    this.params = params;
  }
}
