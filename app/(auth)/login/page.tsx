import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { LoginForm } from "@/core/auth/components/login-form";
import { NoticeToast } from "@/core/auth/components/notice-toast";
import { safeNextPath } from "@/core/auth/next-path";
import { getCurrentUser } from "@/core/auth/session";
import { Card, CardDescription, CardHeader, CardTitle } from "@/core/ui/card";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth.login");
  return { title: t("title") };
}

const notices = { "signed-out": "signedOut", "reset-done": "passwordUpdated" } as const;

function noticeKey(value: unknown) {
  return typeof value === "string" && value in notices
    ? notices[value as keyof typeof notices]
    : null;
}

// Reads the session and the URL per request: navigations here block by design (auth pages).
export const instant = false;

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  // Already signed in: nothing to do here.
  if (await getCurrentUser()) redirect(next);

  const t = await getTranslations("auth");
  const notice = noticeKey(params.notice);

  return (
    <Card>
      <CardHeader>
        <CardTitle level={1}>{t("login.title")}</CardTitle>
        <CardDescription>{t("login.description")}</CardDescription>
      </CardHeader>
      <LoginForm next={next} />
      {notice ? <NoticeToast message={t(`notices.${notice}`)} /> : null}
    </Card>
  );
}
