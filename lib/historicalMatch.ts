export const HISTORICAL_STAT_COLUMNS = [
  ["k", "K", "Kicks"], ["hb", "H", "Handballs"], ["d", "D", "Disposals"],
  ["m", "M", "Marks"], ["g", "G", "Goals"], ["b", "B", "Behinds"],
  ["t", "T", "Tackles"], ["ho", "HO", "Hitouts"],
  ["ff", "FF", "Free kicks for"], ["fa", "FA", "Free kicks against"],
] as const;

export type HistoricalPlayer = {
  name: string;
  position: string;
  club: string;
  selection_marker: string;
  counts_to_total: boolean;
  stats: Record<(typeof HISTORICAL_STAT_COLUMNS)[number][0], number | null>;
  points: number | null;
  contribution: number;
  source_row: number;
};

export type HistoricalMatch = {
  season_year: number;
  round_number: number;
  afl_round: number;
  matchup_index: number | null;
  match_code?: string;
  source: { filename: string; sheet: string; sha256: string };
  teams: { name: string; score: number; players: HistoricalPlayer[] }[];
};

export function hasHistoricalPlayerStats(season: number | null, round: number, matchup: number | null): boolean {
  return available(season, `round-${round}-match-${matchup}`);
}
import availability from "../data/history/player-stats-availability.json" with { type: "json" };


export function hasHistoricalFinalStats(season: number | null, code: string): boolean {
  return available(season, `final-${code}`);
}

function available(season: number | null, key: string): boolean {
  return season !== null && ((availability as Record<string, string[]>)[String(season)] ?? []).includes(key);
}
