// "Llamar" / "Escribir" on a contact's page (slot `record.crm.contact.actions`, user testing C16):
// the first phone and e-mail of the contact as tel: and mailto: links in the page's header, so a
// salesperson on a visit taps the number instead of copying it out of the form; on a person of a
// company, the company as a link (round 2, C05). Read as the signed-in person (the slot checked
// read on contacts; RLS reads the rows).
import { Building2, Mail, Phone } from "lucide-react";
import Link from "next/link";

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
    (tx) => tx<
      { phones: unknown; emails: unknown; company_id: string | null; company: string | null }[]
    >`
      select c.phones, c.emails, co.id::text as company_id, co.name as company
      from app.crm_contacts c
      left join app.crm_contacts co on co.id = c.company_id and co.deleted_at is null
      where c.id = ${recordId}::uuid and c.deleted_at is null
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
      {found.company_id && found.company ? (
        <Link
          href={`/crm/contacts/${found.company_id}`}
          className={link}
          aria-label={context.t("crm.links.company", { company: found.company })}
        >
          <Building2 aria-hidden="true" />
          <span className="truncate">{found.company}</span>
        </Link>
      ) : null}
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
