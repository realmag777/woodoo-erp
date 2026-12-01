-- Inventory: the kind of document a stock move comes from, in words for the moves list's filter
-- (user testing round 1, task C): an order, a delivery note, or none (a manual adjustment, a
-- goods in or out). Read-only expression of the model field `source_type`; no table changes.

create function app.inventory_move_source_type(p_source_subject text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_source_subject
    when 'sales.order' then 'order'
    when 'sales.delivery' then 'delivery'
    else coalesce(p_source_subject, 'none')
  end
$$;

revoke execute on function app.inventory_move_source_type(text) from public;
grant execute on function app.inventory_move_source_type(text) to authenticated;
