"use client";

// The app menu below 1024 px (docs/design.md 11.1): a drawer from the left, 280 px (max 85 vw),
// opened by the menu button of the top bar. Focus is trapped while open and returns to the
// button; Escape, a swipe, the close button or choosing a link closes it.
import { LockableLink } from "@/core/ui/lockable-link";
import { useTranslations } from "next-intl";

import { Wordmark } from "@/core/components/wordmark";
import { DrawerTitle, SideDrawer, SideDrawerContent } from "@/core/ui/drawer";

import { NavList } from "./nav-list";
import { useShell, type ShellMenuItem } from "./shell-context";

export function MobileNav({
  items,
  appName,
  closeLabel,
}: {
  items: readonly ShellMenuItem[];
  appName: string;
  closeLabel: string;
}) {
  const t = useTranslations("shell.nav");
  const { drawerOpen, setDrawerOpen } = useShell();
  const close = () => setDrawerOpen(false);
  return (
    <SideDrawer open={drawerOpen} onOpenChange={setDrawerOpen}>
      <SideDrawerContent closeLabel={closeLabel}>
        <DrawerTitle className="sr-only">{t("title")}</DrawerTitle>
        <LockableLink
          href="/"
          aria-label={appName}
          onClick={close}
          className="flex h-10 items-center self-start rounded-md px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Wordmark name={appName} />
        </LockableLink>
        <nav aria-label={t("label")} className="flex flex-1 flex-col">
          <NavList items={items} onNavigate={close} />
        </nav>
      </SideDrawerContent>
    </SideDrawer>
  );
}
