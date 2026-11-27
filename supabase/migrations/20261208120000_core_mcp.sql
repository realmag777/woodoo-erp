-- MCP gateway (stage 7a, DIRECTRICES 2.6, 6.2): a module's MCP tool is granted to a key by name
-- (the key map's `tools`). Its effective right is that entry and the tool's own permission
-- (app.can: key ∩ role), so a key never exceeds its owner either.

-- May the acting key use the module tool `tool`? A person signed in without a key: yes (their
-- role decides through the tool's permission). An agent or integration: only when its own usable
-- key — not revoked, not expired, not disabled, of the actor's type, of the acting user — names
-- the tool with true. Anything else: no.
create function app.key_tool_allowed(tool text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when app.actor_type() = 'human' and app.current_key_id() is null then auth.uid() is not null
    when app.actor_type() in ('agent', 'integration') then exists (
      select 1
      from app.core_access_keys k
      join app.core_profiles p on p.user_id = k.user_id and p.is_active
      where k.id = app.current_key_id()
        and k.user_id = auth.uid()
        and k.type = case app.actor_type() when 'agent' then 'mcp' else 'rest' end
        and k.revoked_at is null
        and k.disabled_at is null
        and (k.expires_at is null or k.expires_at > now())
        and k.permissions -> 'tools' -> tool = 'true'::jsonb
    )
    else false
  end
$$;

revoke execute on function app.key_tool_allowed(text) from public;
grant execute on function app.key_tool_allowed(text) to authenticated;
