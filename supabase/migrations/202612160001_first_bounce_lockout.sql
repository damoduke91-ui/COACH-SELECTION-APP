begin;

-- The existing schedule switch remains opt-in. Older seasons retain their saved schedule.
create function public.set_first_bounce_lockout() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  opening timestamptz;
  expected integer;
begin
  if new.season_year is distinct from 2027 then return new; end if;
  if new.lockout_enabled is not true then
    new.lockout_at := null;
    return new;
  end if;

  -- A postponement must not reopen selections once a round has locked.
  if tg_op = 'UPDATE' and old.season_year = new.season_year
     and old.current_afl_round = new.current_afl_round and old.lockout_enabled
     and old.lockout_at <= clock_timestamp() then
    new.lockout_at := old.lockout_at;
    return new;
  end if;

  expected := case when new.current_afl_round = 13 then 8
                   when new.current_afl_round between 11 and 15 then 7
                   when new.current_afl_round between 1 and 24 then 9 end;
  select min(utc_start_time) into opening from public.afl_matches
    where environment = new.environment and season_year = new.season_year
      and afl_round = new.current_afl_round
    having count(*) = expected and count(distinct afl_match_id) = expected
      and count(utc_start_time) = expected
      and bool_and(coalesce(status in ('SCHEDULED','LIVE','POST_GAME','POSTGAME','CONCLUDED','COMPLETED'),false))
      and bool_and(extract(year from utc_start_time at time zone 'Australia/Melbourne') = new.season_year);
  new.lockout_at := opening;
  return new;
end $$;

create trigger set_first_bounce_lockout
before insert or update of season_year, current_afl_round, lockout_at, lockout_enabled
on public.app_settings for each row execute function public.set_first_bounce_lockout();

create function public.refresh_first_bounce_lockout() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if tg_op = 'UPDATE' and old.utc_start_time is not distinct from new.utc_start_time
     and old.status is not distinct from new.status and old.afl_round = new.afl_round
     and old.environment = new.environment and old.season_year = new.season_year then
    return null;
  end if;
  -- The settings trigger resolves the new deadline in the same transaction.
  update public.app_settings s set lockout_at = s.lockout_at, updated_at = now()
    where s.season_year = 2027 and s.lockout_enabled
      and (s.lockout_at is null or s.lockout_at > clock_timestamp())
      and ((tg_op <> 'INSERT' and s.environment = old.environment and s.season_year = old.season_year
              and s.current_afl_round = old.afl_round)
        or (tg_op <> 'DELETE' and s.environment = new.environment and s.season_year = new.season_year
              and s.current_afl_round = new.afl_round));
  return null;
end $$;

create trigger refresh_first_bounce_lockout
after insert or update or delete on public.afl_matches
for each row execute function public.refresh_first_bounce_lockout();

-- Enforce the deadline for coach writes even with a stale tab or inaccurate device clock.
create function public.guard_first_bounce_selection() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  env text;
  yr integer;
begin
  if tg_op = 'DELETE' then env := old.environment; yr := old.season_year;
  else env := new.environment; yr := new.season_year; end if;
  if yr = 2027 and auth.role() = 'authenticated' and exists (
    select 1 from public.app_settings s where s.environment = env and s.season_year = yr
      and s.lockout_enabled and s.lockout_at <= clock_timestamp()
  ) and not exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.environment = env and p.role = 'admin'
  ) then
    raise exception 'Team selection closed at first bounce.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create trigger guard_first_bounce_selection before insert or update or delete
on public.coach_team_selections for each row execute function public.guard_first_bounce_selection();

revoke all on function public.set_first_bounce_lockout(), public.refresh_first_bounce_lockout(),
  public.guard_first_bounce_selection() from public;
commit;
