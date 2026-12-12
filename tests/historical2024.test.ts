import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { buildFinalsBracket } from "../lib/finals.ts";
import { buildLadderStandings } from "../lib/ladder.ts";
import { hasHistoricalPlayerStats, hasHistoricalFinalStats, type HistoricalMatch } from "../lib/historicalMatch.ts";

const read = (name: string) => JSON.parse(fs.readFileSync(new URL(`../data/history/${name}`, import.meta.url), "utf8"));
const season = read("2024.json");
const matches: Record<string, HistoricalMatch> = read("2024-player-stats.json");

test("2024 matches the saved ladder and all finals opponents, with The Cattery as premier", () => {
  assert.deepEqual(buildLadderStandings(season.regular_results).map(({ percentage, ...row }) => row), season.ladder);
  const bracket = buildFinalsBracket(season.regular_results, season.finals_results);
  assert.equal(bracket.premier?.name, "The Cattery");
  for (const final of bracket.matches) {
    const match = matches[`final-${final.code}`];
    assert.equal(match.teams[0].name, final.home?.name);
    assert.equal(match.teams[0].score, final.homeScore);
    assert.equal(match.teams[1].name, final.away?.name);
    assert.equal(match.teams[1].score, final.awayScore);
  }
});

test("all 62 2024 games reconcile raw statistics, counted points and the original results", () => {
  assert.equal(Object.keys(matches).length, 62);
  assert.deepEqual(Object.keys(matches), read("player-stats-availability.json")["2024"]);
  let rows = 0;
  let scoring = 0;
  for (const [key, match] of Object.entries(matches)) {
    assert.equal(match.season_year, 2024);
    assert.equal(match.source.sha256, season.source.sha256);
    const result = match.match_code
      ? season.finals_results.find((row: { match_code: string }) => row.match_code === match.match_code)
      : season.regular_results.find((row: { round_number: number; matchup_index: number }) => row.round_number === match.round_number && row.matchup_index === match.matchup_index);
    assert(result, key);
    assert(match.match_code ? hasHistoricalFinalStats(2024, match.match_code) : hasHistoricalPlayerStats(2024, match.round_number, match.matchup_index));
    for (const [index, team] of match.teams.entries()) {
      assert.equal(team.name, result[`coach_${index + 1}_name`]);
      assert.equal(team.score, result[`coach_${index + 1}_score`]);
      assert.equal(team.players.length, 46);
      assert.equal(new Set(team.players.map(player => player.name)).size, 46);
      assert.equal(team.players.reduce((sum, player) => sum + player.contribution, 0), team.score);
      rows += team.players.length;
      for (const player of team.players) {
        assert.equal(player.counts_to_total, player.selection_marker === "X");
        assert.equal(player.contribution, player.counts_to_total ? player.points : 0);
        if (!player.counts_to_total) continue;
        scoring++;
        for (const value of Object.values(player.stats)) assert.equal(typeof value, "number");
        const { k, hb, d, m, g, b, t, ho, ff, fa } = player.stats;
        assert.equal(d, k! + hb!);
        assert.equal(player.points, d! * 3 + m! * 4 + g! * 6 + b! + t! * 4 + ho! + ff! - fa!);
      }
    }
  }
  assert.equal(rows, 5704);
  assert.equal(scoring, 2229);
  const notes = read("2024-player-stats-report.json").notes;
  assert.equal(notes.length, 3);
  for (const note of notes) {
    assert.equal(matches[note.match].teams.find(team => team.name === note.team)!.players.filter(player => player.counts_to_total).length, 17);
  }
  assert.equal(matches["round-1-match-1"].afl_round, 1);
  assert.equal(matches["round-2-match-1"].afl_round, 1);
  assert.equal(matches["round-9-match-1"].afl_round, 16);
  assert.equal(matches["round-10-match-1"].afl_round, 16);
});
