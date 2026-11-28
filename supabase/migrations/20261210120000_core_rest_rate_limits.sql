-- REST API rate limits with headers (stage 8a, DIRECTRICES 10.7): the REST gateway answers
-- `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every request, so the
-- limiter also says how many hits are left. The sliding estimate of 20261128120100 moves into
-- app.rate_limit_estimate_at (same logic, same table, same buckets); app.rate_limit_hit_at keeps
-- its signature and answer, and app.rate_limit_take answers the estimate as headers need it.
-- No new table: nothing to protect with RLS beyond app.core_rate_limits (no policy, as before).

-- Counts one hit on `bucket` at `at` and returns the sliding estimate of the hits of the last
-- `window_seconds`, this one included (see 20261128120100_core_rate_limits_sliding.sql). Not
-- granted to anyone: only the functions below (security definer) call it.
create function app.rate_limit_estimate_at(
  bucket text,
  max integer,
  window_seconds integer,
  at timestamptz
)
returns numeric
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_epoch numeric;
  v_window timestamptz;
  v_previous timestamptz;
  v_count integer;
  v_before integer;
  v_share numeric;
begin
  if rate_limit_estimate_at.bucket is null
    or char_length(rate_limit_estimate_at.bucket) not between 1 and 200
  then
    raise exception using errcode = '22023', message = 'rate limit bucket must have 1 to 200 characters';
  end if;
  if rate_limit_estimate_at.max is null or rate_limit_estimate_at.max < 1 then
    raise exception using errcode = '22023', message = 'rate limit max must be at least 1';
  end if;
  if rate_limit_estimate_at.window_seconds is null
    or rate_limit_estimate_at.window_seconds not between 1 and 86400
  then
    raise exception using errcode = '22023', message = 'rate limit window must be 1 to 86400 seconds';
  end if;
  if rate_limit_estimate_at.at is null then
    raise exception using errcode = '22023', message = 'rate limit instant is required';
  end if;

  v_epoch := extract(epoch from rate_limit_estimate_at.at);
  v_window := to_timestamp(
    floor(v_epoch / rate_limit_estimate_at.window_seconds) * rate_limit_estimate_at.window_seconds
  );
  v_previous := v_window - make_interval(secs => rate_limit_estimate_at.window_seconds);
  v_share := (v_epoch - extract(epoch from v_window)) / rate_limit_estimate_at.window_seconds;

  insert into app.core_rate_limits as r (bucket, window_start, count)
  values (rate_limit_estimate_at.bucket, v_window, 1)
  on conflict (bucket, window_start) do update set count = r.count + 1
  returning r.count into v_count;

  select r.count into v_before
  from app.core_rate_limits r
  where r.bucket = rate_limit_estimate_at.bucket and r.window_start = v_previous;

  delete from app.core_rate_limits r
  where r.bucket = rate_limit_estimate_at.bucket and r.window_start < v_previous;

  if random() < 0.01 then
    delete from app.core_rate_limits r
    where r.window_start < rate_limit_estimate_at.at - interval '2 days';
  end if;

  return v_count + coalesce(v_before, 0) * (1 - v_share);
end
$$;

revoke execute on function app.rate_limit_estimate_at(text, integer, integer, timestamptz)
  from public;

-- Same signature, grants and answer as before: whether the estimate is within `max`.
create or replace function app.rate_limit_hit_at(
  bucket text,
  max integer,
  window_seconds integer,
  at timestamptz
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select app.rate_limit_estimate_at($1, $2, $3, $4) <= $2
$$;

-- One hit now, answered for the headers: allowed, hits left in the window (0 at the limit) and
-- seconds until the current fixed window ends (when the oldest hits start to weigh less).
create function app.rate_limit_take(bucket text, max integer, window_seconds integer)
returns table (allowed boolean, remaining integer, reset_seconds integer)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    e.estimate <= $2,
    greatest(0, floor($2 - e.estimate))::integer,
    greatest(1, ceil($3 - mod(extract(epoch from e.at), $3)))::integer
  from (
    select app.rate_limit_estimate_at($1, $2, $3, clock_timestamp()) as estimate,
      clock_timestamp() as at
  ) e
$$;

revoke execute on function app.rate_limit_take(text, integer, integer) from public;
grant execute on function app.rate_limit_take(text, integer, integer) to anon, authenticated;
