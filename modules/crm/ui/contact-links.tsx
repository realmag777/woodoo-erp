// "Llamar" / "Escribir" on a contact's page (slot `record.crm.contact.actions`, user testing C16):
// the first phone and e-mail of the contact as tel: and mailto: links in the page's header, so a
// salesperson on a visit taps the number instead of copying it out of the form. Read as the
// signed-in person (the slot checked read on contacts; RLS reads the row).
import { Mail, Phone } from "lucide-react";

import { requireUser } from "@/core/auth/session";
import { withActor } from "@/core/db";
import { cn } from "@/core/lib/utils";
import { buttonVariants } from "@/core/ui/button";
import { viewContext } from "@/core/views/format";
import type { RecordSlotProps } from "@/core/views/module-page";

import { firstText, mailHref, telHref } from "../links";

export default async function ContactLinks({ recordId }: RecordSlotProps) {
  const [{ actor }, context] = await Promise.all([requireUser(), viewContext()]);
  if (!/^[0-9a-f-]{36}$/i.test(recordId)) return null;
  const [found] = await withActor(
    actor,
    (tx) => tx<{ phones: unknown; emails: unknown }[]>`
      select phones, emails from app.crm_contacts
      where id = ${recordId}::uuid and deleted_at is null
    `,
  );
  if (!found) return null;
  const phone = firstText(found.phones);
  const email = firstText(found.emails);
  const tel = phone ? telHref(phone) : null;
  const mail = email ? mailHref(email) : null;
  const link = cn(buttonVariants({ variant: "outline" }), "max-w-full");
  return (
    <>
      {tel && phone ? (
        <a href={tel} className={link} aria-label={context.t("crm.links.call", { phone })}>
          <Phone aria-hidden="true" />
          <span className="truncate">{phone}</span>
        </a>
      ) : null}
      {mail && email ? (
        <a href={mail} className={link} aria-label={context.t("crm.links.email", { email })}>
          <Mail aria-hidden="true" />
          <span className="truncate">{email}</span>
        </a>
      ) : null}
    </>
  );
}
