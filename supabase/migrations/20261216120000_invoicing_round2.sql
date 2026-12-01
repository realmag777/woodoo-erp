-- Module invoicing, user-testing round 2 (docs/qa/round-2/triage.md, task D1):
-- - A draft invoice is deleted (soft) by the person who made it or by someone who issues invoices
--   (managers, admins); the sales team now holds the delete level on invoices for that, and this
--   guard keeps them to their own drafts. Issued invoices stay locked (the invoices' guard).
--   Deleting a draft made from an order frees what it took of the order (the lines' guard and the
--   app count only invoices not deleted); restoring it (an undo) is refused when the order's lines
--   were invoiced again meanwhile.
-- - A payment or refund is named in the audit log and the history by its reference, or else by
--   its invoice's number, with its amount ("F2026-0005 · 84,70 €", a refund negative): `title`,
--   kept by the database (no UUID for payments without a reference).

-- Draft deletion ----------------------------------------------------------------------------------

create function app.invoicing_invoices_delete_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.actor_type() = 'system' or new.deleted_at is not distinct from old.deleted_at then
    return new;
  end if;
  if old.status <> 'draft' then
    raise exception using errcode = '23514', constraint = 'invoicing_invoices_locked',
      message = 'an issued invoice cannot be changed';
  end if;
  if not app.can('invoicing_issue', 'write') and old.created_by is distinct from auth.uid() then
    raise exception using errcode = '23514', constraint = 'invoicing_invoices_delete_own',
      message = 'a draft is deleted by its creator or by someone who issues invoices';
  end if;
  -- Back from deleted: its order lines must still fit within what was ordered. Each order line is
  -- locked first, as the lines' guard does (in id order), so a restore and a new invoice of the
  -- same order line never both pass.
  if new.deleted_at is null and old.order_id is not null and old.kind = 'normal' then
    perform pg_advisory_xact_lock(hashtextextended('invoicing.order_line:' || x.order_line_id, 0))
    from (
      select distinct l.order_line_id
      from app.invoicing_invoice_lines l
      where l.invoice_id = old.id and l.deleted_at is null and l.order_line_id is not null
      order by l.order_line_id
    ) x;
  end if;
  if new.deleted_at is null and old.order_id is not null and old.kind = 'normal' and exists (
    select 1
    from app.invoicing_invoice_lines l
    join app.sales_order_lines ol on ol.id = l.order_line_id
    where l.invoice_id = old.id and l.deleted_at is null
      and l.quantity + coalesce((
        select sum(x.quantity)
        from app.invoicing_invoice_lines x
        join app.invoicing_invoices i on i.id = x.invoice_id
        where x.order_line_id = l.order_line_id and x.deleted_at is null
          and i.deleted_at is null and i.kind = 'normal' and i.id <> old.id
      ), 0) > ol.quantity
  ) then
    raise exception using errcode = '23514', constraint = 'invoicing_invoices_restore_invoiced',
      message = 'the order lines of this draft were invoiced again';
  end if;
  return new;
end
$$;

revoke execute on function app.invoicing_invoices_delete_guard() from public;

create trigger invoicing_invoices_delete_guard
  before update of deleted_at on app.invoicing_invoices
  for each row execute function app.invoicing_invoices_delete_guard();

-- Payment titles ----------------------------------------------------------------------------------

-- "F2026-0005 · 84,70 €": the reference, or the invoice's number; the amount with a decimal comma,
-- negative for a refund (money out). Data, like a reference: the same in every language.
create function app.invoicing_payment_title(
  p_invoice uuid,
  p_reference text,
  p_kind text,
  p_amount bigint
)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select left(concat_ws(' · ',
    coalesce(nullif(btrim(p_reference), ''),
      (select coalesce(i.number, i.reference) from app.invoicing_invoices i where i.id = p_invoice)),
    replace(to_char((case when p_kind = 'refund' then -p_amount else p_amount end) / 100.0,
      'FM999999999990.00'), '.', ',')
      || case when (select i.currency from app.invoicing_invoices i where i.id = p_invoice) = 'EUR'
        then ' €'
        else ' ' || coalesce((select i.currency from app.invoicing_invoices i
          where i.id = p_invoice), '') end
  ), 200)
$$;

revoke execute on function app.invoicing_payment_title(uuid, text, text, bigint) from public;

alter table app.invoicing_payments add column title text check (char_length(title) <= 200);

create function app.invoicing_payments_titled()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.title := app.invoicing_payment_title(new.invoice_id, new.reference, new.kind, new.amount);
  return new;
end
$$;

revoke execute on function app.invoicing_payments_titled() from public;

create trigger invoicing_payments_titled
  before insert or update of reference, kind, amount, invoice_id on app.invoicing_payments
  for each row execute function app.invoicing_payments_titled();

-- Existing payments get their title (no guard or audit on this fix-up).
alter table app.invoicing_payments disable trigger user;
update app.invoicing_payments
set title = app.invoicing_payment_title(invoice_id, reference, kind, amount);
alter table app.invoicing_payments enable trigger user;
