-- Module inventory: the sales-source stock move rule, tightened now that sales documents exist
-- (carried over from 4a, brief 05 "Simplifications"). A reservation, release or out whose source
-- is a sales order or a delivery note is allowed without write on stock moves only when the
-- actor may write **that** document row: write on the document's subject and the row visible to
-- them under its table's RLS. A made-up id, an id of another table and a document the actor
-- cannot see are refused. Every other move still needs write on stock moves.
--
-- Inventory does not know the sales tables: the document's table comes from the core's registry
-- of audited tables (subject -> table), read here as the caller (SECURITY INVOKER), so the
-- document's own row policy decides. Quantity-vs-lines matching stays in server code.
create or replace function app.inventory_document_move_allowed(
  p_kind text,
  p_source_subject text,
  p_source_id uuid
)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_table text;
  v_id_column text;
  v_found boolean;
begin
  if p_kind is null or p_kind not in ('reservation', 'release', 'out')
    or p_source_id is null
    or p_source_subject is null
    or p_source_subject not in ('sales.order', 'sales.delivery')
    or not app.can(p_source_subject, 'write')
  then
    return false;
  end if;
  select a.table_name, a.id_column into v_table, v_id_column
  from app.core_audited_tables a
  where a.subject = p_source_subject;
  if v_table is null then
    return false;
  end if;
  -- The table name is the registry's (regclass quotes it); the id is a parameter.
  execute format('select exists (select 1 from %s where %I = $1)', v_table::regclass, v_id_column)
    into v_found
    using p_source_id;
  return coalesce(v_found, false);
end
$$;

revoke execute on function app.inventory_document_move_allowed(text, text, uuid) from public;
grant execute on function app.inventory_document_move_allowed(text, text, uuid) to authenticated;
