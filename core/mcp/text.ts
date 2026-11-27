// The language of MCP answers: English, the language of the tool descriptions (stage 7
// simplification). Labels, refusals and preview notes come from the same catalogs as the web UI
// (DIRECTRICES 4.1) — the core's and every module's — read without a request (an MCP call has no
// session or cookie).
import "server-only";

import { createTranslator } from "next-intl";

import { withModuleMessages } from "../i18n/module-messages";
import type { ModuleManifest } from "../modules";
import { createViewContext, type Translate, type ViewContext } from "../views/format";
import { getMessages } from "@/messages";

const MCP_LOCALE = "en";

/** A view context in English with the core's and the modules' messages. */
export function mcpTextContext(manifests: readonly Pick<ModuleManifest, "id" | "messages">[]) {
  const messages = withModuleMessages(getMessages(MCP_LOCALE), manifests, MCP_LOCALE);
  const translate = createTranslator({
    locale: MCP_LOCALE,
    messages,
    // A missing key answers the key itself (the catalog tests keep them complete).
    onError: () => undefined,
    getMessageFallback: ({ key, namespace }) => (namespace ? `${namespace}.${key}` : key),
  });
  const t: Translate = (key, params) => translate(key as never, params as never);
  return createViewContext(MCP_LOCALE, t) satisfies ViewContext;
}
