import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { ResetPasswordForm } from "@/core/auth/components/reset-password-form";
import { passwordLinkTypes, type PasswordLinkType } from "@/core/auth/schemas";
import { Alert } from "@/core/ui/alert";
import { Card, CardDescription, CardHeader, CardTitle } from "@/core/ui/card";

export async function generateMetadata({
  searchParams,
}: PageProps<"/reset-password">): Promise<Metadata> {
  const [t, params] = await Promise.all([getTranslations("auth.reset"), searchParams]);
  return { title: params.type === "invite" ? t("setupTitle") : t("title") };
}

// Reads the session and the URL per request: navigations here block by design (auth pages).
export const instant = false;

const isLinkType = (value: unknown): value is PasswordLinkType =>
  typeof value === "string" && (passwordLinkTypes as readonly string[]).includes(value);

// The e-mail link carries `token_hash` and `type`: `recovery` (password reset) or `invite`
// (the password-setup e-mail of a user an administrator created). Opening the page uses nothing
// up: the token is checked only when the new password is submitted, so link scanners that open
// e-mail links cannot spend it.
export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const params = await searchParams;
  const t = await getTranslations("auth.reset");
  const tokenHash = typeof params.token_hash === "string" ? params.token_hash : null;
  const kind = isLinkType(params.type) ? params.type : null;
  const valid = kind !== null && tokenHash !== null && /^[A-Za-z0-9_-]{8,512}$/.test(tokenHash);
  const setup = kind === "invite";

  return (
    <Card>
      <CardHeader>
        <CardTitle level={1}>{setup ? t("setupTitle") : t("title")}</CardTitle>
        <CardDescription>{setup ? t("setupDescription") : t("description")}</CardDescription>
      </CardHeader>
      {valid ? (
        <ResetPasswordForm tokenHash={tokenHash} kind={kind} />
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
