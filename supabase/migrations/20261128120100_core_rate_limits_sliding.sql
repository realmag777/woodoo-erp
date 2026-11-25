-- Core: the rate limiter becomes a sliding window (stage 2.6b review; DIRECTRICES 10.7, 14.3).
--
-- The fixed window of 20261123120300_core_rate_limits.sql reset every count at each boundary,
-- so `max` hits just before a boundary and `max` just after went through: up to 2 × max in a
-- moment. Now each hit is judged on an estimate of the last `window_seconds`: the hits of the
-- current fixed window plus those of the previous one, weighted by the part of the previous
-- window still inside the sliding range:
--
--   estimate = current + previous × (1 − elapsed share of the current window)
--
-- A burst of hits is judged the same wherever the boundary falls. Every hit counts, refused
-- ones too (an attacker who keeps trying stays refused). Same table, same bucket hashes.
--
-- It is an approximation: the previous window's hits are assumed spread evenly over it. When
-- they all came right at its end, a true `window_seconds` span can hold up to just under
-- 2 × max — never as a burst, only spread out as the weight of the previous window fades. That
-- is accepted: it is far tighter than the fixed window, needs two rows per bucket, and the limits
-- (sign-in, password reset, keys) are meant to stop floods, not to count exactly.

-- The limiter at a given instant: the logic, with the clock passed in so tests can place hits on
-- either side of a boundary without waiting for the wall clock. Not granted to anyone: only
-- app.rate_limit_hit (below) and the database owner (tests) call it.
create function app.rate_limit_hit_at(
  bucket text,
  max integer,
  window_seconds integer,
  at timestamptz
)
returns boolean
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
  if rate_limit_hit_at.bucket is null or char_length(rate_limit_hit_at.bucket) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'rate limit bucket must have 1 to 200 characters';
  end if;
  if rate_limit_hit_at.max is null or rate_limit_hit_at.max < 1 then
    raise exception using errcode = '22023', message = 'rate limit max must be at least 1';
  end if;
  if rate_limit_hit_at.window_seconds is null
    or rate_limit_hit_at.window_seconds not between 1 and 86400
  then
    raise exception using errcode = '22023', message = 'rate limit window must be 1 to 86400 seconds';
  end if;
  if rate_limit_hit_at.at is null then
    raise exception using errcode = '22023', message = 'rate limit instant is required';
  end if;

  v_epoch := extract(epoch from rate_limit_hit_at.at);
  v_window := to_timestamp(
    floor(v_epoch / rate_limit_hit_at.window_seconds) * rate_limit_hit_at.window_seconds
  );
  v_previous := v_window - make_interval(secs => rate_limit_hit_at.window_seconds);
  -- How far into the current window this hit is, from 0 (its start) to just under 1.
  v_share := (v_epoch - extract(epoch from v_window)) / rate_limit_hit_at.window_seconds;

  insert into app.core_rate_limits as r (bucket, window_start, count)
  values (rate_limit_hit_at.bucket, v_window, 1)
  on conflict (bucket, window_start) do update set count = r.count + 1
  returning r.count into v_count;

  select r.count into v_before
  from app.core_rate_limits r
  where r.bucket = rate_limit_hit_at.bucket and r.window_start = v_previous;

  -- Only the previous window is still needed.
  delete from app.core_rate_limits r
  where r.bucket = rate_limit_hit_at.bucket and r.window_start < v_previous;

  if random() < 0.01 then
    delete from app.core_rate_limits r where r.window_start < rate_limit_hit_at.at - interval '2 days';
  end if;

  return v_count + coalesce(v_before, 0) * (1 - v_share) <= rate_limit_hit_at.max;
end
$$;

revoke execute on function app.rate_limit_hit_at(text, integer, integer, timestamptz) from public;

-- Same signature and grants as before: counts one hit on `bucket` now and returns whether the
-- sliding estimate of the last `window_seconds` is within `max`. Atomic under concurrency
-- (INSERT ... ON CONFLICT DO UPDATE).
create or replace function app.rate_limit_hit(bucket text, max integer, window_seconds integer)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select app.rate_limit_hit_at($1, $2, $3, clock_timestamp())
$$;
