// The keys of the core catalog (messages/es.json) as a type: a value of type CoreMessageKey is a
// key of a leaf message, so a misspelt or deleted key fails typecheck (DIRECTRICES 4.2), and
// translators take it without a cast.
import type { MessageKeys, Messages, NestedKeyOf } from "next-intl";

export type CoreMessageKey = MessageKeys<Messages, NestedKeyOf<Messages>>;
