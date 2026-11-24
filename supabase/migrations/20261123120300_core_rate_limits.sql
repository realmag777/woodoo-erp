-- Core: fixed-window rate limiter in Postgres (DIRECTRICES 10.7, 14.3). Works on serverless
-- without another service. The table is reachable only through app.rate_limit_hit, which is
-- callable before authentication (sign-in, password reset, key checks run as `anon`).

create table app.core_rate_limits (
  bucket text not null check (char_length(bucket) between 1 and 200),
  window_start timestamptz not null,
  count integer not null default 1 check (count >= 1),
  primary key (bucket, window_start)
);

-- RLS on and no policy for anon or authenticated: no direct access at all (DIRECTRICES 2.3).
alter table app.core_rate_limits enable row level security;

-- Counts one hit on `bucket` in the current window of `window_seconds` and returns whether it
-- is within `max`. Atomic under concurrency (INSERT ... ON CONFLICT DO UPDATE). Windows of this
-- bucket that have ended are removed on the way; about one call in a hundred also removes
-- every window older than two days (window_seconds is at most one day).
create function app.rate_limit_hit(bucket text, max integer, window_seconds integer)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_window timestamptz;
  v_count integer;
begin
  if rate_limit_hit.bucket is null or char_length(rate_limit_hit.bucket) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'rate limit bucket must have 1 to 200 characters';
  end if;
  if rate_limit_hit.max is null or rate_limit_hit.max < 1 then
    raise exception using errcode = '22023', message = 'rate limit max must be at least 1';
  end if;
  if rate_limit_hit.window_seconds is null or rate_limit_hit.window_seconds not between 1 and 86400 then
    raise exception using errcode = '22023', message = 'rate limit window must be 1 to 86400 seconds';
  end if;

  v_window := to_timestamp(
    floor(extract(epoch from clock_timestamp()) / rate_limit_hit.window_seconds)
      * rate_limit_hit.window_seconds
  );

  insert into app.core_rate_limits as r (bucket, window_start, count)
  values (rate_limit_hit.bucket, v_window, 1)
  on conflict (bucket, window_start) do update set count = r.count + 1
  returning r.count into v_count;

  delete from app.core_rate_limits r
  where r.bucket = rate_limit_hit.bucket and r.window_start < v_window;

  if random() < 0.01 then
    delete from app.core_rate_limits r where r.window_start < clock_timestamp() - interval '2 days';
  end if;

  return v_count <= rate_limit_hit.max;
end
$$;

revoke execute on function app.rate_limit_hit(text, integer, integer) from public;
grant execute on function app.rate_limit_hit(text, integer, integer) to anon, authenticated;
