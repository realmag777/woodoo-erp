// Typed message keys for next-intl: a wrong key or a missing placeholder fails typecheck.
import type { Locale } from "./config";
import type { Messages } from "@/messages";

declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: Messages;
  }
}
