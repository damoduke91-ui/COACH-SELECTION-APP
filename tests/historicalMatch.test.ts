import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { hasHistoricalPlayerStats, hasHistoricalFinalStats, type HistoricalMatch } from "../lib/historicalMatch.ts";
import { buildFinalsBracket } from "../lib/finals.ts";

const sample: HistoricalMatch = JSON.parse(fs.readFileSync(new URL("../data/history/2025-round-1-match-1.json", import.meta.url), "utf8"));
const season = JSON.parse(fs.readFileSync(new URL("../data/history/2025.json", import.meta.url), "utf8"));

test("2025 sample player contributions reproduce the independently imported match result", () => {
  const result = season.regular_results.find((row: { round_number: number; matchup_index: number }) => row.round_number === 1 && row.matchup_index === 1);
  assert.equal(sample.teams.length, 2);
  for (const [index, team] of sample.teams.entries()) {
    assert.equal(team.name, result[`coach_${index + 1}_name`]);
    assert.equal(team.score, result[`coach_${index + 1}_score`]);
    assert.equal(team.players.length, 46);
    assert.equal(team.players.filter(player => player.counts_to_total).length, 18);
    assert.equal(team.players.reduce((sum, player) => sum + player.contribution, 0), team.score);
    for (const player of team.players) {
      assert.equal(player.counts_to_total, player.selection_marker === "X");
      assert.equal(player.contribution, player.counts_to_total ? player.points : 0);
      if (!player.counts_to_total) continue;
      const { d, k, hb, m, g, b, t, ho, ff, fa } = player.stats;
      for (const value of Object.values(player.stats)) assert.equal(typeof value, "number");
      assert.equal(d, k! + hb!);
      assert.equal(player.points, d! * 3 + m! * 4 + g! * 6 + b! + t! * 4 + ho! + ff! - fa!);
    }
  }
});

test("unavailable stats remain null, and a recorded zero remains zero", () => {
  const players = sample.teams.flatMap(team => team.players);
  const missing = players.find(player => player.name === "Zak Butters")!;
  assert.equal(missing.points, null);
  assert.equal(missing.stats.k, null);
  assert.equal(missing.counts_to_total, false);
  assert.equal(players.find(player => player.name === "Dayne Zorko")!.stats.ho, 0);
});

test("only imported 2025 games advertise player statistics", () => {
  assert(hasHistoricalPlayerStats(2025, 1, 1));
  for (const [year, round, match] of [[2026, 1, 1], [2027, 1, 1], [2025, 15, 1], [2025, 1, 5]]) {
    assert.equal(hasHistoricalPlayerStats(year, round, match), false);
  }
  assert.equal(hasHistoricalPlayerStats(null, 1, 1), false);
  assert.equal(hasHistoricalFinalStats(2025, "GF"), true);
  assert.equal(hasHistoricalFinalStats(2026, "GF"), false);
  assert.equal(hasHistoricalFinalStats(2025, "unknown"), false);
});

test("all 62 games reconcile player contributions, raw stats, opponents and final results", () => {
  const matches: Record<string, HistoricalMatch> = JSON.parse(read("2025-player-stats.json"));
  const availability = JSON.parse(read("player-stats-availability.json"));
  assert.equal(Object.keys(matches).length, 62);
  assert.deepEqual(Object.keys(matches), availability["2025"]);
  const bracket = buildFinalsBracket(season.regular_results, season.finals_results);
  let squadRows = 0;
  let scoringRows = 0;
  for (const [key, match] of Object.entries(matches)) {
    const result = match.match_code
      ? season.finals_results.find((row: { match_code: string }) => row.match_code === match.match_code)
      : season.regular_results.find((row: { round_number: number; matchup_index: number }) => row.round_number === match.round_number && row.matchup_index === match.matchup_index);
    assert(result, key);
    if (match.match_code) {
      const final = bracket.matches.find(row => row.code === match.match_code)!;
      assert.equal(match.teams[0].name, final.home?.name);
      assert.equal(match.teams[1].name, final.away?.name);
    }
    for (const [index, team] of match.teams.entries()) {
      assert.equal(team.name, result[`coach_${index + 1}_name`], key);
      assert.equal(team.score, result[`coach_${index + 1}_score`], key);
      assert.equal(team.players.reduce((sum, player) => sum + player.contribution, 0), team.score, key);
      assert.equal(new Set(team.players.map(player => player.name)).size, 46, key);
      squadRows += team.players.length;
      for (const player of team.players) {
        assert.equal(player.contribution, player.counts_to_total ? player.points : 0);
        assert.equal(player.counts_to_total, player.selection_marker === "X");
        if (!player.counts_to_total) continue;
        scoringRows++;
        const { k, hb, d, m, g, b, t, ho, ff, fa } = player.stats;
        for (const value of Object.values(player.stats)) assert.equal(typeof value, "number");
        assert.equal(d, k! + hb!);
        assert.equal(player.points, d! * 3 + m! * 4 + g! * 6 + b! + t! * 4 + ho! + ff! - fa!);
      }
    }
  }
  assert.equal(squadRows, 5704);
  assert.equal(scoringRows, 2231);
  assert.equal(matches["round-13-match-2"].teams[0].players.filter(player => player.counts_to_total).length, 17);
});

function read(name: string) {
  return fs.readFileSync(new URL(`../data/history/${name}`, import.meta.url), "utf8");
}
