import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { historicalDatabaseMatch, type HistoricalStatRow } from "../lib/historicalDatabaseMatch.ts";
import type { HistoricalMatch } from "../lib/historicalMatch.ts";

const read = (name: string) => JSON.parse(fs.readFileSync(new URL(`../data/history/${name}`, import.meta.url), "utf8"));
const rows: HistoricalStatRow[] = read("2024-player-stat-rows.json");
const matches: Record<string, HistoricalMatch> = read("2024-player-stats.json");

test("all 62 database games reproduce the workbook view exactly, including nulls and excluded players", () => {
  for (const match of Object.values(matches)) {
    const scope = { environment: "production", season: 2024, round: match.round_number,
      matchup: match.matchup_index ?? 0, finalCode: match.match_code ?? null };
    const key = scope.finalCode ?? `R${String(scope.round).padStart(2, "0")}-M${scope.matchup}`;
    const result = { coach_1_name: match.teams[0].name, coach_1_score: match.teams[0].score,
      coach_2_name: match.teams[1].name, coach_2_score: match.teams[1].score };
    const selected = rows.filter(r => r.match_key === key).reverse();
    assert.deepEqual(historicalDatabaseMatch(selected, result, scope), match);
    assert.equal(historicalDatabaseMatch(selected.slice(1), result, scope), null);
    assert.equal(historicalDatabaseMatch(selected, result, { ...scope, environment: "preview" }), null);
    const wrongCoach = structuredClone(selected);
    wrongCoach[0].coach_id = 999;
    assert.equal(historicalDatabaseMatch(wrongCoach, result, scope), null);
  }
});
