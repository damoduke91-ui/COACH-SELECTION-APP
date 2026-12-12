import { FINALS_TEAM_NAMES } from "./finals.ts";
import { HISTORICAL_STAT_COLUMNS, type HistoricalMatch } from "./historicalMatch.ts";

export type HistoricalStatRow = {
  environment: string;
  season_year: number;
  match_key: string;
  round_number: number | null;
  matchup_index: number | null;
  finals_code: string | null;
  afl_round: number;
  coach_id: number;
  team_side: number;
  player_key: string;
  player_name: string;
  club_code: string;
  position: string;
  selection_marker: string | null;
  counts_to_total: boolean;
  points: number | null;
  contribution: number;
  source_file: string;
  source_sheet: string;
  source_sha256: string;
  source_row: number;
} & Record<(typeof HISTORICAL_STAT_COLUMNS)[number][0], number | null>;

export type HistoricalResult = {
  coach_1_name: string | null; coach_1_score: number | null;
  coach_2_name: string | null; coach_2_score: number | null;
};

// Preserve the workbook view, including missing values and non-scoring players.
// 2024's verified import has exactly 46 squad players per coach in every game.
export function historicalDatabaseMatch(
  rows: HistoricalStatRow[], result: HistoricalResult,
  scope: { environment: string; season: number; round: number; matchup: number; finalCode: string | null },
): HistoricalMatch | null {
  if (scope.season !== 2024 || rows.length !== 92) return null;
  const weeks: Record<string, number> = { QF: 1, EF: 1, SF1: 2, SF2: 2, PF: 3, GF: 4 };
  const first = rows[0];
  const key = scope.finalCode ?? `R${String(scope.round).padStart(2, "0")}-M${scope.matchup}`;
  if (scope.finalCode && !weeks[scope.finalCode]) return null;
  if (rows.some(row => row.environment !== scope.environment || row.season_year !== scope.season
    || row.match_key !== key || row.finals_code !== scope.finalCode
    || row.round_number !== (scope.finalCode ? null : scope.round)
    || row.matchup_index !== (scope.finalCode ? null : scope.matchup)
    || row.afl_round !== first.afl_round || row.source_sha256 !== first.source_sha256
    || row.source_file !== first.source_file || row.source_sheet !== first.source_sheet
    || ![1, 2].includes(row.team_side))) return null;
  if (scope.finalCode && first.afl_round !== 20 + weeks[scope.finalCode]) return null;
  const teams: HistoricalMatch["teams"] = [];
  for (const side of [1, 2] as const) {
    const players = rows.filter(row => row.team_side === side).sort((a, b) => a.source_row - b.source_row);
    const name = result[`coach_${side}_name`];
    const score = result[`coach_${side}_score`];
    if (!name || score === null || players.length !== 46
      || new Set(players.map(row => row.player_key)).size !== 46
      || new Set(players.map(row => row.source_row)).size !== 46
      || players.some(row => FINALS_TEAM_NAMES[row.coach_id] !== name
        || row.counts_to_total !== (row.selection_marker === "X")
        || !Number.isInteger(row.contribution)
        || row.contribution !== (row.counts_to_total ? row.points : 0))
      || players.reduce((sum, row) => sum + row.contribution, 0) !== score) return null;
    teams.push({ name, score, players: players.map(row => ({
      name: row.player_name, position: row.position, club: row.club_code,
      selection_marker: row.selection_marker ?? "", counts_to_total: row.counts_to_total,
      stats: Object.fromEntries(HISTORICAL_STAT_COLUMNS.map(([stat]) => [stat, row[stat]])) as HistoricalMatch["teams"][number]["players"][number]["stats"],
      points: row.points, contribution: row.contribution, source_row: row.source_row,
    })) });
  }
  return {
    season_year: scope.season, round_number: scope.finalCode ? 14 + weeks[scope.finalCode] : scope.round,
    afl_round: first.afl_round, matchup_index: scope.finalCode ? null : scope.matchup,
    ...(scope.finalCode ? { match_code: scope.finalCode } : {}),
    source: { filename: first.source_file, sheet: first.source_sheet, sha256: first.source_sha256 }, teams,
  };
}
