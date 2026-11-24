import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ForgotPasswordForm } from "@/core/auth/components/forgot-password-form";
import { Card, CardDescription, CardHeader, CardTitle } from "@/core/ui/card";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth.forgot");
  return { title: t("title") };
}

// Reads the session and the URL per request: navigations here block by design (auth pages).
export const instant = false;

export default async function ForgotPasswordPage() {
  const t = await getTranslations("auth.forgot");
  return (
    <Card>
      <CardHeader>
        <CardTitle level={1}>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <ForgotPasswordForm />
    </Card>
  );
}
