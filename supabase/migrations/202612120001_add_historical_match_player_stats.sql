-- Additive historical backfill. Existing results, archives and season locks are
-- untouched. Only the service-role RPC may insert; reruns cannot overwrite data.
BEGIN;

CREATE TABLE IF NOT EXISTS public.historical_match_player_stats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment text NOT NULL CHECK (environment IN ('production', 'preview')),
  season_year integer NOT NULL CHECK (season_year BETWEEN 2000 AND 2100),
  match_key text NOT NULL,
  round_number integer,
  matchup_index integer,
  finals_code text CHECK (finals_code IN ('QF', 'EF', 'SF1', 'SF2', 'PF', 'GF')),
  afl_round integer NOT NULL CHECK (afl_round > 0),
  coach_id integer NOT NULL CHECK (coach_id > 0),
  team_side smallint NOT NULL CHECK (team_side IN (1, 2)),
  player_key text NOT NULL CHECK (length(btrim(player_key)) > 0),
  player_name text NOT NULL CHECK (length(btrim(player_name)) > 0),
  club_code text NOT NULL,
  position text NOT NULL,
  selection_marker text,
  counts_to_total boolean NOT NULL,
  k integer CHECK (k >= 0), hb integer CHECK (hb >= 0),
  d integer CHECK (d >= 0), m integer CHECK (m >= 0),
  g integer CHECK (g >= 0), b integer CHECK (b >= 0),
  t integer CHECK (t >= 0), ho integer CHECK (ho >= 0),
  ff integer CHECK (ff >= 0), fa integer CHECK (fa >= 0),
  points integer,
  contribution integer NOT NULL,
  source_file text NOT NULL,
  source_sheet text NOT NULL,
  source_row integer NOT NULL CHECK (source_row > 1),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (environment, season_year, match_key, coach_id, player_key),
  UNIQUE (environment, season_year, match_key, team_side, source_row),
  FOREIGN KEY (environment, season_year)
    REFERENCES public.competition_seasons (environment, season_year),
  FOREIGN KEY (environment, season_year, round_number, matchup_index)
    REFERENCES public.super8_match_results (environment, season_year, round_number, matchup_index),
  FOREIGN KEY (environment, season_year, finals_code)
    REFERENCES public.finals_results (environment, season_year, match_code),
  CHECK (
    (finals_code IS NULL AND round_number IS NOT NULL AND round_number > 0
      AND matchup_index IS NOT NULL AND matchup_index > 0
      AND match_key = 'R' || lpad(round_number::text, 2, '0') || '-M' || matchup_index::text)
    OR (finals_code IS NOT NULL AND round_number IS NULL AND matchup_index IS NULL AND match_key = finals_code)
  ),
  CHECK (counts_to_total = (COALESCE(selection_marker, '') = 'X')),
  CHECK ((counts_to_total AND points IS NOT NULL AND contribution = points
    AND k IS NOT NULL AND hb IS NOT NULL AND d IS NOT NULL AND m IS NOT NULL
    AND g IS NOT NULL AND b IS NOT NULL AND t IS NOT NULL AND ho IS NOT NULL
    AND ff IS NOT NULL AND fa IS NOT NULL) OR (NOT counts_to_total AND contribution = 0)),
  CHECK (d = k + hb),
  CHECK (points = d * 3 + m * 4 + g * 6 + b + t * 4 + ho + ff - fa)
);

ALTER TABLE public.historical_match_player_stats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.historical_match_player_stats FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.historical_match_player_stats TO authenticated, service_role;
DROP POLICY IF EXISTS "Members can read their environment's archived player stats" ON public.historical_match_player_stats;
CREATE POLICY "Members can read their environment's archived player stats"
ON public.historical_match_player_stats FOR SELECT TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.profiles p
    WHERE p.id = (SELECT auth.uid()) AND p.environment = historical_match_player_stats.environment)
  AND EXISTS (SELECT 1 FROM public.competition_seasons s
    WHERE s.environment = historical_match_player_stats.environment
      AND s.season_year = historical_match_player_stats.season_year AND s.status = 'archived')
);

CREATE OR REPLACE FUNCTION public.import_historical_match_player_stats(
  p_environment text, p_season_year integer, p_source_sha256 text, p_rows jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  season_status text;
  existing_count integer;
  inserted_count integer;
  expected_games integer;
  actual_games integer;
BEGIN
  IF p_environment IS NULL OR p_environment NOT IN ('production', 'preview')
    OR p_season_year IS NULL OR p_season_year NOT BETWEEN 2000 AND 2100
    OR p_source_sha256 IS NULL OR p_source_sha256 !~ '^[0-9a-f]{64}$'
    OR p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'Invalid historical import scope or payload';
  END IF;
  IF jsonb_array_length(p_rows) = 0 THEN RAISE EXCEPTION 'No player rows supplied'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('historical-player-stats:' || p_environment), p_season_year);
  SELECT status INTO season_status FROM public.competition_seasons
    WHERE environment = p_environment AND season_year = p_season_year FOR SHARE;
  IF season_status IS DISTINCT FROM 'archived' THEN
    RAISE EXCEPTION 'Historical player imports require an archived season';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) r WHERE
      r->>'environment' IS DISTINCT FROM p_environment
      OR (r->>'season_year')::integer IS DISTINCT FROM p_season_year
      OR r->>'source_sha256' IS DISTINCT FROM p_source_sha256
      OR r ?| ARRAY['id', 'imported_at', 'updated_at']) THEN
    RAISE EXCEPTION 'Mixed scope, workbook or server-managed fields in payload';
  END IF;
  SELECT count(*) INTO existing_count FROM public.historical_match_player_stats
    WHERE environment = p_environment AND season_year = p_season_year;
  IF existing_count > 0 THEN
    IF existing_count <> jsonb_array_length(p_rows) OR EXISTS (
      (SELECT to_jsonb(h) - ARRAY['id','imported_at','updated_at']
        FROM public.historical_match_player_stats h
        WHERE environment = p_environment AND season_year = p_season_year
       EXCEPT ALL SELECT value FROM jsonb_array_elements(p_rows))
      UNION ALL
      (SELECT value FROM jsonb_array_elements(p_rows)
       EXCEPT ALL SELECT to_jsonb(h) - ARRAY['id','imported_at','updated_at']
        FROM public.historical_match_player_stats h
        WHERE environment = p_environment AND season_year = p_season_year)
    ) THEN RAISE EXCEPTION 'Existing historical stats differ; review required, nothing overwritten'; END IF;
    RETURN jsonb_build_object('inserted', 0, 'existing', existing_count, 'source_sha256', p_source_sha256);
  END IF;

  INSERT INTO public.historical_match_player_stats (
    environment, season_year, match_key, round_number, matchup_index, finals_code,
    afl_round, coach_id, team_side, player_key, player_name, club_code, position,
    selection_marker, counts_to_total, k, hb, d, m, g, b, t, ho, ff, fa,
    points, contribution, source_file, source_sheet, source_row, source_sha256
  ) SELECT
    environment, season_year, match_key, round_number, matchup_index, finals_code,
    afl_round, coach_id, team_side, player_key, player_name, club_code, position,
    selection_marker, counts_to_total, k, hb, d, m, g, b, t, ho, ff, fa,
    points, contribution, source_file, source_sheet, source_row, source_sha256
  FROM jsonb_populate_recordset(NULL::public.historical_match_player_stats, p_rows);
  GET DIAGNOSTICS inserted_count = ROW_COUNT;

  SELECT (SELECT count(*) FROM public.super8_match_results
    WHERE environment = p_environment AND season_year = p_season_year)
    + (SELECT count(*) FROM public.finals_results
    WHERE environment = p_environment AND season_year = p_season_year) INTO expected_games;
  SELECT count(DISTINCT match_key) INTO actual_games FROM public.historical_match_player_stats
    WHERE environment = p_environment AND season_year = p_season_year;
  IF actual_games <> expected_games THEN RAISE EXCEPTION 'Incomplete season game coverage'; END IF;

  IF EXISTS (SELECT 1 FROM public.historical_match_player_stats h
    WHERE h.environment = p_environment AND h.season_year = p_season_year
    GROUP BY match_key HAVING count(DISTINCT team_side) <> 2 OR count(DISTINCT coach_id) <> 2)
    OR EXISTS (SELECT 1 FROM public.historical_match_player_stats h
    WHERE h.environment = p_environment AND h.season_year = p_season_year
    GROUP BY match_key, team_side HAVING count(DISTINCT coach_id) <> 1 OR count(DISTINCT afl_round) <> 1)
    THEN RAISE EXCEPTION 'Game must have exactly two distinct teams'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.historical_match_player_stats h
    JOIN public.super8_match_results r ON r.environment = h.environment AND r.season_year = h.season_year
      AND r.round_number = h.round_number AND r.matchup_index = h.matchup_index
    WHERE h.environment = p_environment AND h.season_year = p_season_year
    GROUP BY h.match_key, h.team_side, h.coach_id, h.afl_round,
      r.coach_1_id, r.coach_2_id, r.coach_1_score, r.coach_2_score, r.afl_round
    HAVING h.coach_id IS DISTINCT FROM CASE h.team_side WHEN 1 THEN r.coach_1_id ELSE r.coach_2_id END
      OR h.afl_round IS DISTINCT FROM r.afl_round
      OR sum(h.contribution) IS DISTINCT FROM CASE h.team_side WHEN 1 THEN r.coach_1_score ELSE r.coach_2_score END
  ) THEN RAISE EXCEPTION 'Regular game team, AFL round or score does not match saved result'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.historical_match_player_stats h
    JOIN public.finals_results f ON f.environment = h.environment AND f.season_year = h.season_year
      AND f.match_code = h.finals_code
    WHERE h.environment = p_environment AND h.season_year = p_season_year
    GROUP BY h.match_key, h.team_side, f.coach_1_score, f.coach_2_score
    HAVING sum(h.contribution) IS DISTINCT FROM CASE h.team_side WHEN 1 THEN f.coach_1_score ELSE f.coach_2_score END
  ) THEN RAISE EXCEPTION 'Finals player total does not match saved result'; END IF;
  RETURN jsonb_build_object('inserted', inserted_count, 'existing', 0,
    'games', actual_games, 'source_sha256', p_source_sha256);
END;
$$;

REVOKE ALL ON FUNCTION public.import_historical_match_player_stats(text, integer, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_historical_match_player_stats(text, integer, text, jsonb) TO service_role;
COMMENT ON TABLE public.historical_match_player_stats IS
  'Immutable workbook player appearances. Controlled additive backfill; original season archives are unchanged.';
NOTIFY pgrst, 'reload schema';
COMMIT;
