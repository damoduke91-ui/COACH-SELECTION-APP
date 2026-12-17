begin;
create table public.season_player_lists (
  environment text not null,
  season_year integer not null,
  revision integer not null check (revision > 0),
  source text not null,
  players jsonb not null check (jsonb_typeof(players)='array' and jsonb_array_length(players)>=368),
  imported_by uuid not null,
  imported_at timestamptz not null default now(),
  primary key (environment, season_year, revision),
  foreign key (environment,season_year) references public.competition_seasons(environment,season_year)
);
alter table public.season_player_lists enable row level security;
revoke all on public.season_player_lists from public, anon, authenticated, service_role;
grant select,insert on public.season_player_lists to service_role;
alter table public.season_draft_rosters add column player_list_revision integer;

-- Serialize list revisions and the one-time draft for each season.
create function public.guard_player_list_revision() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
declare latest integer;
begin
  perform pg_advisory_xact_lock(hashtext(new.environment),new.season_year);
  select max(revision) into latest from public.season_player_lists
    where environment=new.environment and season_year=new.season_year;
  if tg_table_name='season_draft_rosters' then
    if latest is distinct from new.player_list_revision then raise exception 'Review the latest list first'; end if;
  else
    if new.season_year<>2027 or new.revision<>coalesce(latest,0)+1
      or not exists(select 1 from public.profiles where id=new.imported_by and role='admin' and environment=new.environment)
      or not exists(select 1 from public.competition_seasons s join public.app_settings a using(environment,season_year)
        where s.environment=new.environment and s.season_year=new.season_year and s.status='active')
      or exists(select 1 from public.season_draft_rosters where environment=new.environment and season_year=new.season_year)
    then raise exception 'Player list revision blocked'; end if;
  end if;
  return new;
end $$;
create trigger guard_player_list_revision before insert on public.season_player_lists
  for each row execute function public.guard_player_list_revision();
create trigger guard_roster_list_revision before insert on public.season_draft_rosters
  for each row execute function public.guard_player_list_revision();
notify pgrst,'reload schema';
commit;
