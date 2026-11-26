-- Core (stage 4b): who made the operations of the bulk editor's history (docs/design.md 11.7:
-- date, actor with type, records, status, Undo).
--
-- People read only their own profile (and an admin every profile), so a history of operations
-- the person may see — their own, or on a model they read (app.operation_visible, the policy of
-- app.core_operations) — could not name the colleagues who made them. This function answers the
-- display name of the person behind each bulk operation the caller may see, and only to a caller
-- holding the `bulk` capability (the history's own people); nothing for any other operation or
-- caller. It reads app.core_operations and app.core_profiles past their policies (SECURITY
-- DEFINER), returns names only (no e-mail, role or state) and writes nothing; listed in
-- docs/service-role-usage.md. At most it reveals which colleagues changed a model the caller
-- reads — what the record timeline already shows for each record.
create function app.operation_people(p_ops uuid[])
returns table (operation_id uuid, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, p.display_name
  from app.core_operations o
  join app.core_profiles p on p.user_id = o.user_id
  where app.can('bulk', 'write')
    and o.id = any (p_ops[1:200])
    and o.kind = 'bulk'
    and app.operation_visible(o.id, o.user_id, o.key_id, o.subject)
$$;

revoke execute on function app.operation_people(uuid[]) from public;
grant execute on function app.operation_people(uuid[]) to authenticated;
