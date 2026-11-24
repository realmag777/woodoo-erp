import { getTranslations } from "next-intl/server";

import { signOutAction } from "@/core/auth/actions";
import { requireUser } from "@/core/auth/session";
import { Wordmark } from "@/core/components/wordmark";
import { Button } from "@/core/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/core/ui/card";

// Reads the session per request: navigations here block by design.
export const instant = false;

// Protected placeholder until the app shell and dashboard arrive (stage 2.7).
export default async function Home() {
  const { user } = await requireUser();
  const t = await getTranslations();

  return (
    <main
      id="content"
      tabIndex={-1}
      className="flex flex-1 flex-col items-center px-4 pt-12 pb-12 outline-none md:justify-center md:px-6 md:pt-0"
    >
      <div className="flex w-full max-w-[400px] flex-col gap-6">
        <Wordmark name={t("common.appName")} />
        <Card>
          <CardHeader>
            <CardTitle level={1}>{t("auth.home.greeting", { name: user.displayName })}</CardTitle>
            <CardDescription>{t("auth.home.placeholder")}</CardDescription>
          </CardHeader>
          <form action={signOutAction}>
            <Button type="submit" variant="outline">
              {t("auth.home.signOut")}
            </Button>
          </form>
        </Card>
      </div>
    </main>
  );
}
