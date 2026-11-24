import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { ResetPasswordForm } from "@/core/auth/components/reset-password-form";
import { Alert } from "@/core/ui/alert";
import { Card, CardDescription, CardHeader, CardTitle } from "@/core/ui/card";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth.reset");
  return { title: t("title") };
}

// Reads the session and the URL per request: navigations here block by design (auth pages).
export const instant = false;

// The e-mail link carries `token_hash` and `type=recovery`. Opening the page uses nothing up:
// the token is checked only when the new password is submitted, so link scanners that open
// e-mail links cannot spend it.
export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const params = await searchParams;
  const t = await getTranslations("auth.reset");
  const tokenHash = typeof params.token_hash === "string" ? params.token_hash : null;
  const valid =
    params.type === "recovery" && tokenHash !== null && /^[A-Za-z0-9_-]{8,512}$/.test(tokenHash);

  return (
    <Card>
      <CardHeader>
        <CardTitle level={1}>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      {valid ? (
        <ResetPasswordForm tokenHash={tokenHash} />
      ) : (
        <Alert variant="danger">
          {t("linkInvalid")}{" "}
          <Link href="/forgot-password" className="font-medium underline underline-offset-4">
            {t("requestNew")}
          </Link>
        </Alert>
      )}
    </Card>
  );
}
