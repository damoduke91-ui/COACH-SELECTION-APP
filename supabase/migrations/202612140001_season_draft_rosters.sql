begin;
create table public.season_draft_rosters (
 environment text not null, season_year integer not null,
 pools jsonb not null check (jsonb_typeof(pools)='object'),
 picks jsonb not null check (jsonb_array_length(picks)=368),
 mapping jsonb not null, source text not null,
 imported_by uuid not null, imported_at timestamptz not null default now(),
 primary key(environment,season_year),
 foreign key(environment,season_year) references public.competition_seasons(environment,season_year)
);
alter table public.season_draft_rosters enable row level security;
revoke all on public.season_draft_rosters from public, anon, authenticated, service_role;
grant select(environment,season_year,pools) on public.season_draft_rosters to authenticated;
grant select,insert on public.season_draft_rosters to service_role;
create policy roster_read on public.season_draft_rosters for select to authenticated using
(exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.environment=season_draft_rosters.environment));
create function public.guard_draft_insert() returns trigger language plpgsql set search_path = pg_catalog,public as $$
begin
 if new.season_year < 2027 or not exists(select 1 from public.profiles where id=new.imported_by and role='admin' and environment=new.environment)
 then raise exception 'Admin required'; end if;
 perform 1 from public.competition_seasons s join public.app_settings a using(environment,season_year)
 where s.environment=new.environment and s.season_year=new.season_year and s.status='active' for share;
 if not found then raise exception 'Inactive season'; end if;
 lock table public.coach_team_selections,public.round_submissions in share mode;
 if exists(select 1 from public.coach_team_selections where environment=new.environment and season_year=new.season_year)
 or exists(select 1 from public.round_submissions where environment=new.environment and season_year=new.season_year)
 or exists(select 1 from public.super8_match_results where environment=new.environment and season_year=new.season_year)
 then raise exception 'Season already in use'; end if;
 return new;
end $$;
create trigger guard_draft_insert before insert on public.season_draft_rosters for each row execute function public.guard_draft_insert();
notify pgrst,'reload schema';
commit;