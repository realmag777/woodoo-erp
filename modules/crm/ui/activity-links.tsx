// On an activity's page (slot `record.crm.activity.actions`, user testing round 2 L05): what a
// call on the phone needs at the top — "Vencida" when it is past due and not done, its contact as
// a link, and the contact's first phone as a tel: button. Read as the signed-in person (RLS): a
// person who may not read contacts sees only the overdue mark.
import { Phone, UserRound } from "lucide-react";
import Link from "next/link";

import { requireUser } from "@/core/auth/session";
import { withActor } from "@/core/db";
import { cn } from "@/core/lib/utils";
import { buttonVariants } from "@/core/ui/button";
import { StatusBadge } from "@/core/ui/status-badge";
import { viewContext } from "@/core/views/format";
import type { RecordSlotProps } from "@/core/views/module-page";

import { firstText, telHref } from "../links";

import { isOverdue } from "./overdue";

export default async function ActivityLinks({ recordId }: RecordSlotProps) {
  const [{ actor }, context] = await Promise.all([requireUser(), viewContext()]);
  if (!/^[0-9a-f-]{36}$/i.test(recordId)) return null;
  const found = await withActor(actor, async (tx) => {
    const [activity] = await tx<{ due_at: Date; done: boolean; contact_id: string | null }[]>`
      select due_at, done, contact_id::text as contact_id from app.crm_activities
      where id = ${recordId}::uuid and deleted_at is null
    `;
    if (!activity) return null;
    const [contact] = activity.contact_id
      ? await tx<{ id: string; name: string; phones: unknown }[]>`
          select id::text as id, name, phones from app.crm_contacts
          where id = ${activity.contact_id}::uuid and deleted_at is null
        `
      : [];
    return { activity, contact };
  });
  if (!found) return null;
  const { activity, contact } = found;
  const phone = contact ? firstText(contact.phones) : null;
  const tel = phone ? telHref(phone) : null;
  const link = cn(buttonVariants({ variant: "outline" }), "max-w-full");
  return (
    <>
      {isOverdue(activity.due_at, activity.done) ? (
        <StatusBadge tone="overdue" className="self-center">
          {context.t("crm.activity.overdue")}
        </StatusBadge>
      ) : null}
      {contact ? (
        <Link href={`/crm/contacts/${contact.id}`} className={link}>
          <UserRound aria-hidden="true" />
          <span className="truncate">{contact.name}</span>
        </Link>
      ) : null}
      {tel && phone ? (
        <a href={tel} className={link} aria-label={context.t("crm.links.call", { phone })}>
          <Phone aria-hidden="true" />
          <span className="truncate">{phone}</span>
        </a>
      ) : null}
    </>
  );
}
