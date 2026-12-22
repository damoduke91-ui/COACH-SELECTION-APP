begin;

-- Keep the correction, scoreboard and successful check marker in one transaction.
create function public.correct_final_afl_match(
  p_env text, p_round integer, p_match integer, p_final timestamptz,
  p_checked timestamptz, p_previous jsonb, p_players jsonb, p_results jsonb
) returns integer language plpgsql security invoker set search_path=pg_catalog,public as $$
declare
  game public.afl_matches%rowtype;
  codes text[];
  changed integer;
  scored integer;
  refreshed integer;
begin
  perform pg_advisory_xact_lock(hashtext(p_env || ':2027:' || p_round::text));
  perform 1 from public.app_settings where environment=p_env and season_year=2027 for share;
  if not found then raise exception 'Season changed'; end if;
  perform 1 from public.competition_seasons where environment=p_env and season_year=2027 and status='active' for share;
  if not found then raise exception 'Season inactive'; end if;
  select * into strict game from public.afl_matches where environment=p_env and season_year=2027
    and afl_round=p_round and afl_match_id=p_match and final_imported_at=p_final
    and status in ('POST_GAME','POSTGAME','CONCLUDED','COMPLETED') for update;
  if p_checked is null or p_checked<=coalesce(game.last_polled_at,p_final) then return 0; end if;
  codes:=array[coalesce(game.home_app_team_code,game.home_team_code),coalesce(game.away_app_team_code,game.away_team_code)];
  if exists (select 1 from public.afl_round_finalisation where environment=p_env and season_year=2027
    and afl_round=p_round and (csv_imported_at is not null or active_source='csv')) or
    exists (select 1 from public.afl_player_round_stats where environment=p_env and season_year=2027
    and afl_round=p_round and afl_team_code=any(codes) and score_source is distinct from 'live') then
    return -1;
  end if;

  -- Reject concurrent edits to any player used for scoring.
  perform 1 from public.afl_player_round_stats where environment=p_env and season_year=2027 and afl_round=p_round for update;
  if (select count(*) from public.afl_player_round_stats where environment=p_env and season_year=2027 and afl_round=p_round)
     is distinct from jsonb_array_length(p_previous) or exists (
    select 1 from public.afl_player_round_stats s where s.environment=p_env and s.season_year=2027
      and s.afl_round=p_round and not exists (
        select 1 from jsonb_to_recordset(p_previous) as x(id text,updated_at timestamptz)
        where x.id=s.id::text and x.updated_at is not distinct from s.updated_at)
  ) then raise exception 'Round changed during correction. Retry.'; end if;

  if (select count(*) from public.afl_player_round_stats where environment=p_env and season_year=2027
      and afl_round=p_round and afl_team_code=any(codes)) is distinct from jsonb_array_length(p_players)
    or (select count(*) from (select afl_team_code from jsonb_populate_recordset(null::public.afl_player_round_stats,p_players)
        where afl_team_code=any(codes) group by afl_team_code having count(distinct player_name)>=20) clubs)<>2
    or (select count(distinct (afl_team_code,player_name)) from jsonb_populate_recordset(null::public.afl_player_round_stats,p_players))
        <>jsonb_array_length(p_players)
    then raise exception 'Incomplete correction'; end if;

  update public.afl_player_round_stats s set
    k=x.k,hb=x.hb,d=x.d,m=x.m,g=x.g,b=x.b,t=x.t,ho=x.ho,ga=x.ga,i50=x.i50,cl=x.cl,cg=x.cg,r50=x.r50,ff=x.ff,fa=x.fa,af=x.af,
    updated_at=p_checked
  from jsonb_populate_recordset(null::public.afl_player_round_stats,p_players) x
  where s.environment=p_env and s.season_year=2027 and s.afl_round=p_round and s.afl_team_code=any(codes)
    and s.score_source='live' and s.afl_team_code=x.afl_team_code and s.player_name=x.player_name;
  get diagnostics changed=row_count;
  if changed<>jsonb_array_length(p_players) then raise exception 'Player identity mismatch'; end if;

  perform 1 from public.super8_match_results where environment=p_env and season_year=2027 and afl_round=p_round for update;
  select count(*) into scored from public.super8_match_results where environment=p_env and season_year=2027 and afl_round=p_round;
  if scored is distinct from jsonb_array_length(p_results) then raise exception 'Results changed during correction'; end if;
  if scored=0 and exists(select 1 from public.season_fixture where environment=p_env and season_year=2027 and afl_round=p_round)
    and not exists(select 1 from public.afl_matches where environment=p_env and season_year=2027 and afl_round=p_round and final_imported_at is null)
    then raise exception 'Waiting for initial Super 8 finalisation'; end if;
  if scored>0 then
    update public.super8_match_results r set
      coach_1_score=case when r.coach_1_id=x.coach_1_id then x.coach_1_score else x.coach_2_score end,
      coach_2_score=case when r.coach_2_id=x.coach_2_id then x.coach_2_score else x.coach_1_score end,
      source_updated_at=p_checked
    from jsonb_populate_recordset(null::public.super8_match_results,p_results) x
    where r.environment=p_env and r.season_year=2027 and r.afl_round=p_round and r.score_source='live_fallback'
      and r.round_number=x.round_number and r.matchup_index=x.matchup_index
      and ((r.coach_1_id,r.coach_2_id)=(x.coach_1_id,x.coach_2_id) or
           (r.coach_1_id,r.coach_2_id)=(x.coach_2_id,x.coach_1_id));
    get diagnostics refreshed=row_count;
    if refreshed<>scored then raise exception 'Protected or inconsistent results'; end if;
  end if;
  update public.afl_matches set last_polled_at=p_checked,last_imported_at=p_checked,updated_at=p_checked where id=game.id;
  return changed;
end $$;
revoke all on function public.correct_final_afl_match(text,integer,integer,timestamptz,timestamptz,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.correct_final_afl_match(text,integer,integer,timestamptz,timestamptz,jsonb,jsonb,jsonb) to service_role;

commit;
