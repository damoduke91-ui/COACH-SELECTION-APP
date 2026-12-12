import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { validateRows, digest, sortedRows } from '../tools/import-historical-player-stats.mjs';
import { FINALS_TEAM_NAMES } from '../lib/finals.ts';

const read = (name: string) => JSON.parse(fs.readFileSync(new URL(`../data/history/${name}`, import.meta.url), 'utf8'));
const season = read('2024.json');
const rows = read('2024-player-stat-rows.json');
const ids = Object.fromEntries(Object.entries(FINALS_TEAM_NAMES).map(([id, name]) => [name, Number(id)]));
const regular = season.regular_results.map((r: Record<string, string | number>) => ({
  ...r, coach_1_id: ids[r.coach_1_name], coach_2_id: ids[r.coach_2_name],
}));

test('all workbook player rows reconcile with results; nulls and source identities survive', () => {
  assert.equal(validateRows(rows, season, regular, season.finals_results).games, 62);
  assert(rows.some((r: { k: number | null }) => r.k === null));
  assert(rows.some((r: { k: number | null }) => r.k === 0));
  assert.equal(new Set(rows.map((r: { player_key: string }) => r.player_key)).size, 413);
  assert.equal(digest(sortedRows(rows)), digest(sortedRows([...rows].reverse())));
});

test('rejects duplicated appearances, incomplete squads and mixed seasons', () => {
  const duplicate = structuredClone(rows);
  duplicate[1] = structuredClone(duplicate[0]);
  assert.throws(() => validateRows(duplicate, season, regular, season.finals_results), /Duplicate/);
  assert.throws(() => validateRows(rows.slice(1), season, regular, season.finals_results));
  const mixed = structuredClone(rows);
  mixed[0].season_year = 2025;
  assert.throws(() => validateRows(mixed, season, regular, season.finals_results));
});

test('rejects fabricated missing stats, changed totals and wrong finals teams', () => {
  const missing = structuredClone(rows);
  missing.find((r: { counts_to_total: boolean }) => r.counts_to_total).k = null;
  assert.throws(() => validateRows(missing, season, regular, season.finals_results));
  const changed = structuredClone(rows);
  changed[0].contribution++;
  assert.throws(() => validateRows(changed, season, regular, season.finals_results));
  const final = structuredClone(rows);
  final.find((r: { finals_code: string }) => r.finals_code === 'GF').coach_id = 8;
  assert.throws(() => validateRows(final, season, regular, season.finals_results));
});

test('rejects changed live results before any import', () => {
  const changed = structuredClone(regular);
  changed[0].coach_1_score++;
  assert.throws(() => validateRows(rows, season, changed, season.finals_results), /Regular result differs/);
});
