// The next-intl request configuration of this app (next.config.ts): the core's, with the
// catalogs of the module list (DIRECTRICES 4.2).
import { createRequestConfig } from "@/core/i18n/request";
import { modules } from "@/modules";

export default createRequestConfig(modules);
