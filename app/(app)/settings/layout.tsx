// The Settings pages inside the app shell (docs/design.md 11.8): the Settings navigation built
// from the slot `settings.sections` — a 220 px side navigation from 768 px; below it, /settings
// lists the sections and each section page has a back link. The shell (app/(app)/layout.tsx)
// gives the top bar, the menu, the client texts and the <main> landmark.
//
// HTTP status: proxy.ts answers a guest's request for /settings/* with a real 307 redirect to
// /login, and a record URL whose id is not a uuid with a real 404, before anything streams.
// requireUser() stays the authoritative check (an ended session — a deactivated user's
// included —, an inactive user); what it catches after the proxy, and a well-formed id of a
// record that does not exist, are answered inside the streamed page (redirect / not-found UI with
// noindex, status 200): with Cache Components a request-time check in a page runs after the
// shell has been sent.
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { SettingsBackLink } from "@/core/settings/components/back-link";
import { SlotOutlet } from "@/core/views/slot-outlet";

import { getEngine } from "@/app/_server/engine";

// Reads the session per request: navigations here block by design.
export const instant = false;

export default async function SettingsLayout({ children }: LayoutProps<"/settings">) {
  const [{ actor }, t, engine] = await Promise.all([requireUser(), getTranslations(), getEngine()]);

  return (
    <div className="flex min-w-0 flex-1 flex-col md:flex-row md:gap-8">
      <nav
        aria-label={t("settings.nav.label")}
        className="hidden md:block md:w-[220px] md:shrink-0"
      >
        <ul className="flex flex-col gap-0.5">
          <SlotOutlet
            engine={engine}
            actor={actor}
            slot="settings.sections"
            props={{ variant: "nav" }}
          />
        </ul>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <SettingsBackLink label={t("settings.nav.back")} />
        {children}
      </div>
    </div>
  );
}
