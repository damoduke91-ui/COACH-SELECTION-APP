import { compareSnapshot, dueCorrections, identity } from "../../../../lib/statCorrections";
import { fullFixtureCheck, refreshScheduledGames } from "../../../../lib/aflScheduleRefresh";
import { NextRequest, NextResponse } from "next/server";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  AflMatchRow,
  type AflPlayerRoundStatUpsertRow,
  FINAL_AFL_MATCH_STATUSES,
  fetchAflPlayerStats,
  fetchAflToken,
  flattenAflPlayerStats,
  loadAflPlayerNameAliases,
  mapAflPlayerStats,
} from "../../../../lib/aflLiveStats";
import { calculateRoundResults, finaliseSuper8RoundFromLiveStats } from "../../../../lib/super8LiveFinalisation";
import { requireSeasonYear } from "../../../../lib/season";

import { isLiveStatsAuthorized, resolveAflSeasonId, assertAflFixtureSeason, AflSeasonConfigurationError } from "../../../../lib/liveStatsGuards";
import { createLiveStatsTelemetry } from "../../../../lib/liveStatsTelemetry";

type AdminSupabaseClient = SupabaseClient;

type CronMatchRow = AflMatchRow & {
  utc_start_time: string | null;
  final_imported_at: string | null;
  last_polled_at: string | null;
};

type MatchImportResult = {
  afl_match_id: number;
  label: string;
  status: string | null;
  action: "imported" | "skipped" | "failed";
  reason?: string;
  aflRawRows?: number;
  mappedRows?: number;
  wroteRows?: number;
  teamRowCounts?: Record<string, number>;
};

type MatchStatusRefreshResult = {
  round: number | null;
  rawMatches: number;
  updatedMatches: number;
  skippedMatches: number;
  error?: string;
};

type ProtectedLiveWriteResult = {
  status?: "imported" | "protected";
  written_rows?: number;
  protected_rows?: number;
};

const BEFORE_START_WINDOW_MS = 90 * 60 * 1000;
const AFTER_START_WINDOW_MS = 5 * 60 * 60 * 1000;
const MIN_FINAL_PLAYERS_PER_TEAM = 20;
const AFL_MATCHES_URL = "https://aflapi.afl.com.au/afl/v2/matches";

function getEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing environment variable: ${name}`);
  }

  return value;
}

function isCronAuthorized(request: NextRequest): boolean {
  return isLiveStatsAuthorized(request.headers, request.nextUrl.searchParams, {
    adminSecret: process.env.LIVE_STATS_ADMIN_SECRET,
    cronSecret: process.env.CRON_SECRET,
  });
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function toText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const text = toText(value);
    if (text) return text;
  }

  return "";
}

function getMatchesFromResponse(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;

  const root = asObject(payload);
  const data = asObject(root.data);
  const rootMatches = asArray(root.matches);

  return rootMatches.length ? rootMatches : asArray(data.matches);
}

async function loadCurrentSettings(
  supabase: AdminSupabaseClient,
  environment: string
): Promise<{ currentAflRound: number | null; seasonYear: number }> {
  const { data, error } = await supabase
    .from("app_settings")
    .select("current_afl_round, season_year")
    .eq("environment", environment)
    .maybeSingle();

  if (error) {
    throw new Error(`Current AFL round load failed: ${error.message}`);
  }

  const settings = data as { current_afl_round?: unknown; season_year?: unknown } | null;
  return {
    currentAflRound: toNumber(settings?.current_afl_round),
    seasonYear: requireSeasonYear(settings?.season_year),
  };
}

async function loadSeasonStatus(
  supabase: AdminSupabaseClient,
  environment: string,
  seasonYear: number
): Promise<string> {
  const { data, error } = await supabase
    .from("competition_seasons")
    .select("status")
    .eq("environment", environment)
    .eq("season_year", seasonYear)
    .single();
  if (error) throw new Error(`Season status load failed: ${error.message}`);
  return String(data?.status ?? "");
}

async function refreshMatchStatuses(params: {
  supabase: AdminSupabaseClient;
  environment: string;
  seasonYear: number;
  round: number | null;
  refreshedAt: string;
  includeUpcoming: boolean;
}): Promise<MatchStatusRefreshResult> {
  const { supabase, environment, seasonYear, round, refreshedAt } = params;

  if (!round) {
    return {
      round: null,
      rawMatches: 0,
      updatedMatches: 0,
      skippedMatches: 0,
      error: "Current AFL round is not set; match status refresh skipped.",
    };
  }

  try {
    const url = new URL(AFL_MATCHES_URL);
    url.searchParams.set("competitionId", process.env.AFL_COMPETITION_ID ?? "1");
    url.searchParams.set("compSeasonId", resolveAflSeasonId(seasonYear, process.env.AFL_COMP_SEASON_ID));
    const full = params.includeUpcoming && round <= 24 && fullFixtureCheck(seasonYear, refreshedAt);
    if (full) url.searchParams.set("pageSize", "300");
    else url.searchParams.set("roundNumber", String(round));

    const response = await fetch(url, {
      headers: {
        accept: "application/json",
      },
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`AFL fixture request failed: ${response.status}`);
    }

    const rawMatches = getMatchesFromResponse(await response.json());
    assertAflFixtureSeason(rawMatches, seasonYear);
    let updatedMatches = 0;
    let skippedMatches = 0;

    for (const rawMatch of rawMatches) {
      const match = asObject(rawMatch);
      if (full && asObject(match.round).roundNumber !== round) continue;
      const aflMatchId = toNumber(match.id ?? match.matchId);
      const status = firstText(match.status, match.matchStatus);

      if (!aflMatchId || !status) {
        skippedMatches += 1;
        continue;
      }

      // Set scheduled status together with its verified time, never on its own.
      if (seasonYear === 2027 && (status === "SCHEDULED" || status === "PLACEHOLDER")) continue;

      const { error } = await supabase
        .from("afl_matches")
        .update({
          status,
          updated_at: refreshedAt,
        })
        .eq("environment", environment)
        .eq("season_year", seasonYear)
        .eq("afl_round", round)
        .eq("afl_match_id", aflMatchId);

      if (error) {
        throw new Error(`Match ${aflMatchId} status update failed: ${error.message}`);
      }

      updatedMatches += 1;
    }

    if (seasonYear === 2027) {
      updatedMatches += await refreshScheduledGames(supabase, environment, seasonYear, round, rawMatches, refreshedAt, full);
    }

    return {
      round,
      rawMatches: rawMatches.length,
      updatedMatches,
      skippedMatches,
    };
  } catch (error) {
    if (error instanceof AflSeasonConfigurationError) throw error;
    return {
      round,
      rawMatches: 0,
      updatedMatches: 0,
      skippedMatches: 0,
      error: error instanceof Error ? error.message : "Unknown match status refresh error",
    };
  }
}

function isInPollingWindow(match: CronMatchRow, nowMs: number): boolean {
  const status = (match.status ?? "").toUpperCase();

  if (status === "PLACEHOLDER") return false;
  if (status === "LIVE") return true;
  if (FINAL_AFL_MATCH_STATUSES.has(status)) return true;

  if (!match.utc_start_time) return false;

  const startMs = new Date(match.utc_start_time).getTime();

  if (!Number.isFinite(startMs)) return false;

  return nowMs >= startMs - BEFORE_START_WINDOW_MS && nowMs <= startMs + AFTER_START_WINDOW_MS;
}

async function correctMatch(db:AdminSupabaseClient,match:CronMatchRow,at:string,rows:AflPlayerRoundStatUpsertRow[],codes:string[]){
  const scoped=<T extends string>(table:string,columns:T)=>db.from(table).select(columns)
    .eq("environment",match.environment).eq("season_year",2027).eq("afl_round",match.afl_round);
  const [stats,scores,state]=await Promise.all([
    scoped("afl_player_round_stats","*"),
    scoped("super8_match_results","score_source"),
    scoped("afl_round_finalisation","csv_imported_at,active_source,live_finalised_at").maybeSingle()
  ]);
  if(stats.error || scores.error || state.error) throw Error("Unable to verify correction sources.");
  const old=stats.data as unknown as (AflPlayerRoundStatUpsertRow & {id:number;updated_at:string;score_source:string})[];
  const saved=old.filter(r=>codes.includes(r.afl_team_code));
  const final=state.data as unknown as {csv_imported_at:string|null;active_source:string|null;live_finalised_at:string|null}|null;
  if(final?.csv_imported_at || final?.active_source==="csv" || saved.some(r=>r.score_source!=="live") ||
     scores.data.some(r=>r.score_source!=="live_fallback"))
    return {count:0,reason:"Protected round or match. No correction applied."};
  const count=compareSnapshot(saved,rows);
  if(!count) return {count,reason:"Final statistics rechecked. No changes."};
  if(Boolean(scores.data.length)!==Boolean(final?.live_finalised_at))
    throw Error("Finalisation is incomplete. Retry correction.");
  if(scores.data.length && final?.active_source!=="live_fallback") throw Error("Check active score source before correcting.");
  const results=scores.data.length ? await calculateRoundResults({
    supabase:db,environment:match.environment,seasonYear:2027,aflRound:match.afl_round,finalisedAt:at,
    stats:old.map(r=>rows.find(f=>identity(f)===identity(r))??r)
  }):[];
  const {data,error}=await db.rpc("correct_final_afl_match",{
    p_env:match.environment,p_round:match.afl_round,p_match:match.afl_match_id,
    p_final:match.final_imported_at,p_checked:at,p_players:rows,p_results:results,
    p_previous:old.map(({id,updated_at})=>({id,updated_at}))
  });
  if(error) throw Error("Correction rolled back. "+error.message);
  if(data===-1 || data===0) return {count:0,reason:"Protected or already checked."};
  if(data!==rows.length) throw Error("Unexpected correction response.");
  return {count,reason:count+" corrected players. "+results.length+" Super 8 games recalculated."};
}

async function importMatch(params: {
  supabase: AdminSupabaseClient;
  match: CronMatchRow;
  token: string;
  nameAliases: Map<string, string>;
  importedAt: string;
}): Promise<MatchImportResult> {
  const { supabase, match, token, nameAliases, importedAt } = params;
  const label = `${match.home_team_name} v ${match.away_team_name}`;

  try {
    const correction=!!match.final_imported_at && match.season_year===2027;
    if (match.final_imported_at && !correction) {
      return {
        afl_match_id: match.afl_match_id,
        label,
        status: match.status ?? null,
        action: "skipped",
        reason: "final already imported",
      };
    }

    const aflStats = await fetchAflPlayerStats(match.afl_match_provider_id, token);
    const allStats = flattenAflPlayerStats(aflStats);
    const mappedRows = mapAflPlayerStats(match, aflStats, importedAt, nameAliases);
    const upsertRows = mappedRows.map((mappedRow) => ({
      ...mappedRow.row,
      score_source: "live",
    }));
    const teamRowCounts = upsertRows.reduce<Record<string, number>>((counts, row) => {
      counts[row.afl_team_code] = (counts[row.afl_team_code] ?? 0) + 1;
      return counts;
    }, {});

    if (upsertRows.length === 0) {
      return {
        afl_match_id: match.afl_match_id,
        label,
        status: match.status ?? null,
        action: "failed",
        reason: "no mapped rows",
        aflRawRows: allStats.length,
        mappedRows: 0,
        wroteRows: 0,
        teamRowCounts,
      };
    }

    const matchTeamCodes = [...new Set(upsertRows.map((row) => row.afl_team_code))];
    const { count: protectedCsvRowCount, error: protectedCsvError } = await supabase
      .from("afl_player_round_stats")
      .select("id", { count: "exact", head: true })
      .eq("environment", match.environment)
      .eq("season_year", match.season_year)
      .eq("afl_round", match.afl_round)
      .in("afl_team_code", matchTeamCodes)
      .eq("score_source", "csv");

    if (protectedCsvError) {
      throw new Error(`CSV protection check failed: ${protectedCsvError.message}`);
    }

    if ((protectedCsvRowCount ?? 0) > 0) {
      return {
        afl_match_id: match.afl_match_id,
        label,
        status: match.status ?? null,
        action: "skipped",
        reason: "this match already has protected CSV player statistics",
        mappedRows: upsertRows.length,
        wroteRows: 0,
        teamRowCounts,
      };
    }

    const isFinal = FINAL_AFL_MATCH_STATUSES.has((match.status ?? "").toUpperCase());

    if (isFinal) {
      const expectedTeamCodes = [
        match.home_app_team_code ?? match.home_team_code,
        match.away_app_team_code ?? match.away_team_code,
      ].filter((code): code is string => Boolean(code));

      const incompleteTeamCodes = expectedTeamCodes.filter(
        (teamCode) => (teamRowCounts[teamCode] ?? 0) < MIN_FINAL_PLAYERS_PER_TEAM
      );

      if (expectedTeamCodes.length !== 2 || incompleteTeamCodes.length > 0) {
        return {
          afl_match_id: match.afl_match_id,
          label,
          status: match.status ?? null,
          action: "failed",
          reason:
            expectedTeamCodes.length !== 2
              ? "final snapshot is missing expected team codes"
              : `final snapshot is incomplete for: ${incompleteTeamCodes.join(", ")}`,
          aflRawRows: allStats.length,
          mappedRows: upsertRows.length,
          wroteRows: 0,
          teamRowCounts,
        };
      }
    }

    if(correction){
      const required=["kicks","handballs","disposals","marks","goals","behinds","tackles","hitouts","freesFor","freesAgainst","dreamTeamPoints"];
      if(!isFinal || matchTeamCodes.length!==2 || allStats.length!==mappedRows.length ||
         allStats.some(p=>required.some(key=>!Number.isFinite(p.playerStats?.stats?.[key]))) ||
         matchTeamCodes.some(code=>!upsertRows.some(r=>r.afl_team_code===code && r.d>0)))
        throw Error("Correction skipped. Final AFL data is incomplete.");
      const {count,reason}=await correctMatch(supabase,match,importedAt,upsertRows,matchTeamCodes);
      return {afl_match_id:match.afl_match_id,label,status:match.status??null,
        action:count?"imported":"skipped",reason,mappedRows:mappedRows.length,wroteRows:count?upsertRows.length:0,teamRowCounts};
    }

    const { data: protectedWriteData, error: upsertError } = await supabase.rpc(
      "upsert_live_match_if_unprotected",
      {
        p_environment: match.environment,
        p_season_year: match.season_year,
        p_afl_round: match.afl_round,
        p_team_codes: matchTeamCodes,
        p_rows: upsertRows,
      }
    );

    if (upsertError) {
      throw new Error(`Protected stats upsert failed: ${upsertError.message}`);
    }

    const protectedWrite = protectedWriteData as ProtectedLiveWriteResult | null;
    if (protectedWrite?.status === "protected") {
      return {
        afl_match_id: match.afl_match_id,
        label,
        status: match.status ?? null,
        action: "skipped",
        reason: "CSV player statistics became protected before the live write",
        mappedRows: upsertRows.length,
        wroteRows: 0,
        teamRowCounts,
      };
    }

    if (
      protectedWrite?.status !== "imported" ||
      protectedWrite.written_rows !== upsertRows.length
    ) {
      throw new Error("Protected stats upsert returned an invalid result.");
    }

    const matchUpdatePayload: Record<string, string> = {
      last_polled_at: importedAt,
      last_imported_at: importedAt,
      updated_at: importedAt,
    };

    if (isFinal) {
      matchUpdatePayload.final_imported_at = importedAt;
    }

    const { error: matchUpdateError } = await supabase
      .from("afl_matches")
      .update(matchUpdatePayload)
      .eq("id", match.id)
      .eq("environment", match.environment)
      .eq("season_year", match.season_year);

    if (matchUpdateError) {
      throw new Error(`Match update failed: ${matchUpdateError.message}`);
    }

    return {
      afl_match_id: match.afl_match_id,
      label,
      status: match.status ?? null,
      action: "imported",
      aflRawRows: allStats.length,
      mappedRows: upsertRows.length,
      wroteRows: protectedWrite.written_rows,
      teamRowCounts,
    };
  } catch (error) {
    return {
      afl_match_id: match.afl_match_id,
      label,
      status: match.status ?? null,
      action: "failed",
      reason: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

export async function GET(request: NextRequest) {
  let telemetry: ReturnType<typeof createLiveStatsTelemetry> | undefined;
  try {
    if (!isCronAuthorized(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
    const serviceRoleKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");
    const environment = process.env.APP_ENV ?? process.env.NEXT_PUBLIC_APP_ENV ?? "production";
    const roundParam = request.nextUrl.searchParams.get("round");
    const nowMs = Date.now();
    const importedAt = new Date(nowMs).toISOString();

    if (!supabaseUrl) {
      throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_URL.");
    }

    const supabase: AdminSupabaseClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession: false,
      },
    });

    telemetry = createLiveStatsTelemetry(supabase, environment);
    await telemetry.start();

    let targetRound: number | null = null;
    const controlledSettings = await loadCurrentSettings(supabase, environment);
    const seasonYear = controlledSettings.seasonYear;
    await telemetry.update({ season_year: seasonYear, afl_round: controlledSettings.currentAflRound });
    const seasonStatus = await loadSeasonStatus(supabase, environment, seasonYear);
    if (!['draft', 'active'].includes(seasonStatus)) {
      await telemetry.finish({ status: "skipped", error: "The controlled season is completed or archived; live-stat writes are disabled." });
      return NextResponse.json({
        importedAt,
        environment,
        seasonYear,
        seasonStatus,
        action: "skipped",
        reason: "The controlled season is completed or archived; live-stat writes are disabled.",
      });
    }

    if (roundParam) {
      targetRound = Number(roundParam);

      if (!Number.isInteger(targetRound) || targetRound < 1) {
        await telemetry.finish({ status: "failed", error: "Invalid round" });
        return NextResponse.json({ error: "Invalid round" }, { status: 400 });
      }
    } else {
      targetRound = controlledSettings.currentAflRound;
    }

    await telemetry.update({ afl_round: targetRound });

    // A new season stays paused until its official AFL source has been configured.
    // Explicit but invalid/wrong-season values still fail validation below.
    if (seasonYear !== 2026 && !process.env.AFL_COMP_SEASON_ID?.trim()) {
      const reason = `Live imports paused: AFL source season ${seasonYear} is not configured. Set AFL_COMP_SEASON_ID to the verified source ID when fixtures are ready.`;
      await telemetry.finish({ status: "skipped", error: reason, checked_matches: 0, candidate_matches: 0, results: [] });
      return NextResponse.json({ importedAt, environment, seasonYear, targetRound, action: "skipped", reason, results: [] });
    }

    // Validate even when no round is configured; never reuse 2026's source for a new season.
    resolveAflSeasonId(seasonYear, process.env.AFL_COMP_SEASON_ID);

    const statusRefresh = await refreshMatchStatuses({
      supabase,
      environment,
      seasonYear,
      round: targetRound,
      refreshedAt: importedAt,
      includeUpcoming: !roundParam && seasonStatus === "active",
    });

    let query = supabase
      .from("afl_matches")
      .select(
        "id, environment, season_year, afl_round, afl_match_id, afl_match_provider_id, home_team_provider_id, away_team_provider_id, home_team_code, away_team_code, home_app_team_code, away_app_team_code, home_team_name, away_team_name, status, utc_start_time, final_imported_at, last_polled_at"
      )
      .eq("environment", environment)
      .eq("season_year", seasonYear)
      .order("utc_start_time", { ascending: true });

    if (targetRound && (seasonYear!==2027 || roundParam)) {
      query = query.eq("afl_round", targetRound);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(`Match load failed: ${error.message}`);
    }

    const all=(data??[]) as CronMatchRow[];
    const current=all.filter(m=>!targetRound || m.afl_round===targetRound);
    const corrections=seasonYear===2027 && seasonStatus==="active" ? dueCorrections(all,nowMs):[];
    const matches=current.filter(m=>isInPollingWindow(m,nowMs) && (seasonYear!==2027 || !m.final_imported_at));
    matches.push(...corrections);

    await telemetry.update({ checked_matches: current.length, candidate_matches: matches.length, error: statusRefresh.error ?? null });

    if (matches.length === 0) {
      const finalisation = targetRound
        ? await finaliseSuper8RoundFromLiveStats({
            supabase,
            environment,
            seasonYear,
            aflRound: targetRound,
            finalisedAt: importedAt,
          })
        : null;

      const healthError = [statusRefresh.error, finalisation?.action === "failed" ? finalisation.reason : null].filter(Boolean).join("; ") || null;
      await telemetry.finish({ status: healthError ? "degraded" : "completed", error: healthError });

      return NextResponse.json({
        importedAt,
        environment,
        targetRound,
        statusRefresh,
        finalisation,
        checkedMatches: current.length,
        candidateMatches: 0,
        results: [],
      });
    }

    const nameAliases = await loadAflPlayerNameAliases(supabase, environment);
    const token = await fetchAflToken();
    const results: MatchImportResult[] = [];

    for (const match of matches) {
      const result=await importMatch({
          supabase,
          match,
          token,
          nameAliases,
          importedAt,
        });
      if(match.final_imported_at && seasonYear===2027 && result.action==="skipped"){
        const marker=await supabase.from("afl_matches").update({last_polled_at:importedAt})
          .eq("id",match.id).eq("environment",environment).eq("season_year",seasonYear)
          .eq("final_imported_at",match.final_imported_at).or("last_polled_at.is.null,last_polled_at.lt."+importedAt);
        if(marker.error) throw Error("Unable to record correction check.");
      }
      results.push(result);
      await telemetry.update({ results });
    }

    const finalisation = targetRound
      ? await finaliseSuper8RoundFromLiveStats({
          supabase,
          environment,
          seasonYear,
          aflRound: targetRound,
          finalisedAt: importedAt,
        })
      : null;

    const healthError = [statusRefresh.error, finalisation?.action === "failed" ? finalisation.reason : null].filter(Boolean).join("; ") || null;
    await telemetry.finish({
      status: healthError || results.some((result) => result.action === "failed") ? "degraded" : "completed",
      error: healthError, results,
    });

    return NextResponse.json({
      importedAt,
      environment,
      targetRound,
      statusRefresh,
      finalisation,
      checkedMatches: current.length,
      candidateMatches: matches.length,
      aliasesLoaded: nameAliases.size,
      results,
    });
  } catch (error) {
    await telemetry?.finish({ status: "failed", error: error instanceof Error ? error.message : "Unknown error" });
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
