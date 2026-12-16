import type { SupabaseClient } from "@supabase/supabase-js";

export type StoredGame = {
  afl_round: number;
  afl_match_id: number;
  afl_match_provider_id: string;
  home_team_provider_id: string;
  away_team_provider_id: string;
  status: string;
  utc_start_time: string | null;
  venue: string | null;
  updated_at: string;
};

type FeedGame = {
  id?: number;
  providerId?: string;
  round?: { roundNumber?: number };
  home?: { team?: { providerId?: string } };
  away?: { team?: { providerId?: string } };
  venue?: { name?: string };
  utcStartTime?: string;
  status?: string;
};

export function fullFixtureCheck(year: number, at: string) {
  // The existing live job runs every five minutes. Expand one poll per hour.
  return year === 2027 && new Date(at).getUTCMinutes() < 5;
}

export function planFixtureChanges(stored: StoredGame[], feed: unknown[], year: number) {
  const byId = new Map<number, FeedGame>();
  for (const row of feed) {
    const game = row as FeedGame;
    if (!game?.id) continue;
    if (byId.has(game.id)) throw Error("Duplicate AFL match ID " + game.id);
    byId.set(game.id, game);
  }

  const changes = [];
  for (const old of stored) {
    if (!["SCHEDULED", "PLACEHOLDER"].includes(old.status)) continue;
    const game = byId.get(old.afl_match_id);
    if (!game || !game.providerId || game.providerId !== old.afl_match_provider_id ||
        game.round?.roundNumber !== old.afl_round ||
        !game.home?.team?.providerId || game.home.team.providerId !== old.home_team_provider_id ||
        !game.away?.team?.providerId || game.away.team.providerId !== old.away_team_provider_id) {
      throw Error("Missing or mismatched AFL fixture " + old.afl_match_id);
    }
    if (game.status !== "SCHEDULED") continue;
    const start = game.utcStartTime;
    if (typeof start !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/.test(start) ||
        new Date(start).getUTCFullYear() !== year ||
        new Date(start.slice(0, 10) + "T00:00:00Z").toISOString().slice(0, 10) !== start.slice(0, 10)) {
      throw Error("Invalid AFL start time for " + old.afl_match_id);
    }
    const venue = game.venue?.name?.trim() || old.venue;
    if (old.status === "SCHEDULED" && old.venue === venue &&
        Date.parse(old.utc_start_time ?? "") === Date.parse(start)) continue;
    changes.push({ old, patch: { status: "SCHEDULED", venue, utc_start_time: new Date(start).toISOString() } });
  }
  return changes;
}

export async function refreshScheduledGames(db: SupabaseClient, env: string, year: number,
  round: number, feed: unknown[], at: string, full: boolean) {
  let query = db.from("afl_matches")
    .select("afl_round,afl_match_id,afl_match_provider_id,home_team_provider_id,away_team_provider_id,status,utc_start_time,venue,updated_at")
    .eq("environment", env).eq("season_year", year).is("final_imported_at", null)
    .in("status", ["SCHEDULED", "PLACEHOLDER"]);
  query = full ? query.gte("afl_round", round).lte("afl_round", 24) : query.eq("afl_round", round);
  const { data, error } = await query;
  if (error) throw Error("AFL schedule lookup failed: " + error.message);
  const changes = planFixtureChanges(data ?? [], feed, year);
  let updated = 0;
  // Limit concurrent writes when the AFL publishes several rounds together.
  for (let i = 0; i < changes.length; i += 6) {
    const batch = await Promise.all(changes.slice(i, i + 6).map(({ old, patch }) =>
      db.from("afl_matches").update({ ...patch, updated_at: at })
        .eq("environment", env).eq("season_year", year).eq("afl_round", old.afl_round)
        .eq("afl_match_id", old.afl_match_id).eq("afl_match_provider_id", old.afl_match_provider_id)
        .eq("status", old.status).eq("updated_at", old.updated_at).is("final_imported_at", null)
        .select("afl_match_id")));
    for (const result of batch) {
      if (result.error) throw Error("AFL schedule update failed: " + result.error.message);
      updated += result.data?.length ?? 0;
    }
  }
  return updated;
}
