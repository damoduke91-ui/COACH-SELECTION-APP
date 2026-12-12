import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import snapshots from "../../../../data/history/2025-player-stats.json";
import { historicalDatabaseMatch, type HistoricalStatRow, type HistoricalResult } from "../../../../lib/historicalDatabaseMatch";
import { hasHistoricalPlayerStats, hasHistoricalFinalStats, type HistoricalMatch } from "../../../../lib/historicalMatch";
import { buildFinalsBracket, type FinalsResult } from "../../../../lib/finals";
import { APP_ENV } from "../../../../lib/supabaseAdmin";

export const dynamic = "force-dynamic";

const seasons: Record<number, Record<string, HistoricalMatch>> = { 2025: snapshots };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: NextRequest) {
  const authorization = request.headers.get("authorization") ?? "";
  const match = authorization.match(/^Bearer (\S+)$/i);
  if (!match) return json({ error: "Please sign in to view player statistics." }, 401);
  const params = request.nextUrl.searchParams;
  const season = Number(params.get("season"));
  const round = Number(params.get("round"));
  const matchup = Number(params.get("match"));
  const finalCode = params.get("final");
  const available = finalCode
    ? !params.has("round") && !params.has("match") && hasHistoricalFinalStats(season, finalCode)
    : hasHistoricalPlayerStats(season, round, matchup);
  const key = finalCode ? `final-${finalCode}` : `round-${round}-match-${matchup}`;
  let snapshot = seasons[season]?.[key];
  if (!available || (season !== 2024 && !snapshot)) {
    return json({ error: "Player statistics have not been imported for this game." }, 404);
  }
  try {
    // Use the signed-in user's permissions, never service-role access to serve stats.
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: user, error: authError } = await db.auth.getUser(match[1]);
    if (authError || !user.user) return json({ error: "Please sign in again to view player statistics." }, 401);
    let result: HistoricalResult | null;
    if (finalCode) {
      const [regular, finals] = await Promise.all([
        db.from("super8_match_results").select("round_number,coach_1_name,coach_1_score,coach_2_name,coach_2_score")
          .eq("environment", APP_ENV).eq("season_year", season),
        db.from("finals_results").select("match_code,coach_1_score,coach_2_score")
          .eq("environment", APP_ENV).eq("season_year", season),
      ]);
      if (regular.error || finals.error) return json({ error: "Unable to check the historical final. Please try again." }, 503);
      const final = buildFinalsBracket(regular.data ?? [], (finals.data ?? []) as FinalsResult[]).matches.find(item => item.code === finalCode);
      result = final?.complete ? { coach_1_name: final.home?.name ?? null, coach_1_score: final.homeScore,
        coach_2_name: final.away?.name ?? null, coach_2_score: final.awayScore } : null;
    } else {
      const response = await db.from("super8_match_results")
        .select("coach_1_name,coach_1_score,coach_2_name,coach_2_score")
        .eq("environment", APP_ENV).eq("season_year", season)
        .eq("round_number", round).eq("matchup_index", matchup).maybeSingle();
      if (response.error) return json({ error: "Unable to check the historical result. Please try again." }, 503);
      result = response.data;
    }
    if (!result) return json({ error: "This historical game is not available in this environment." }, 404);
    if (season === 2024) {
      const matchKey = finalCode ?? `R${String(round).padStart(2, "0")}-M${matchup}`;
      const stats = await db.from("historical_match_player_stats").select("*")
        .eq("environment", APP_ENV).eq("season_year", season).eq("match_key", matchKey)
        .order("source_row").limit(1000);
      if (stats.error) return json({ error: "Player statistics could not be loaded. Please try again." }, 503);
      if (!stats.data?.length) return json({ error: "Player statistics have not been imported for this game." }, 404);
      const stored = historicalDatabaseMatch(stats.data as HistoricalStatRow[], result,
        { environment: APP_ENV, season, round, matchup, finalCode });
      if (!stored) return json({ error: "The player statistics do not match this game's recorded result." }, 409);
      snapshot = stored;
    }
    if (snapshot.teams[0].name !== result.coach_1_name || snapshot.teams[0].score !== result.coach_1_score
      || snapshot.teams[1].name !== result.coach_2_name || snapshot.teams[1].score !== result.coach_2_score) {
      return json({ error: "The player statistics do not match this game's recorded result." }, 409);
    }
    return json(snapshot);
  } catch {
    return json({ error: "Player statistics could not be loaded. Please try again." }, 503);
  }
}
