// Settings (docs/design.md 11.8): the sections the person may open, from the slot
// `settings.sections`. Below 768 px this is the way into each section; from 768 px the side
// navigation shows the same entries.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { SectionHeader } from "@/core/settings/components/section-header";
import { SlotOutlet } from "@/core/views/slot-outlet";

import { getEngine } from "@/app/_server/engine";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("settings.title") };
}

export default async function SettingsPage() {
  const [{ actor }, engine, t] = await Promise.all([requireUser(), getEngine(), getTranslations()]);
  return (
    <section className="flex max-w-[720px] flex-col gap-4">
      <SectionHeader title={t("settings.title")} description={t("settings.description")} />
      <ul className="flex flex-col gap-2">
        <SlotOutlet
          engine={engine}
          actor={actor}
          slot="settings.sections"
          props={{ variant: "list" }}
        />
      </ul>
    </section>
  );
}
