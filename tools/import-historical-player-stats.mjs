// node --use-system-ca tools/import-historical-player-stats.mjs 2024 [--apply]
// Dry-run by default. Requires the historical player-stats migration first.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { buildFinalsBracket, FINALS_TEAM_NAMES } from '../lib/finals.ts';

export const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
export const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
export const rowKey = row => `${row.match_key}/${row.coach_id}/${row.player_key}`;
export const cleanRow = ({ id, imported_at, updated_at, ...row }) => row;
export const sortedRows = rows => rows.map(cleanRow).sort((a, b) => rowKey(a).localeCompare(rowKey(b)));

export function validateRows(rows, season, regular, finals) {
  assert.equal(season.season_year, 2024, 'Only reviewed 2024 input is enabled');
  assert.equal(rows.length, 5704, 'Expected all 5,704 squad appearances');
  assert.equal(regular.length, 56, 'Expected all regular results');
  assert.equal(finals.length, 6, 'Expected all finals results');
  for (const source of season.regular_results) {
    const live = regular.find(r => r.round_number === source.round_number && r.matchup_index === source.matchup_index);
    assert(live, 'Missing regular result');
    for (const key of Object.keys(source)) assert.deepEqual(live[key], source[key], `Regular result differs: ${key}`);
    for (const side of [1, 2]) assert.equal(FINALS_TEAM_NAMES[live[`coach_${side}_id`]], live[`coach_${side}_name`]);
  }
  const bracket = buildFinalsBracket(regular, finals);
  assert.equal(bracket.premier?.name, season.premier_name);
  for (const source of season.finals_results) {
    const live = bracket.matches.find(r => r.code === source.match_code);
    assert(live?.complete);
    assert.equal(live.home?.name, source.coach_1_name);
    assert.equal(live.away?.name, source.coach_2_name);
    assert.equal(live.homeScore, source.coach_1_score);
    assert.equal(live.awayScore, source.coach_2_score);
  }
  const groups = new Map();
  const seen = new Set();
  const stats = ['k', 'hb', 'd', 'm', 'g', 'b', 't', 'ho', 'ff', 'fa'];
  for (const row of rows) {
    assert.equal(row.environment, 'production');
    assert.equal(row.season_year, season.season_year);
    assert.equal(row.source_sha256, season.source.sha256);
    assert.equal(row.source_file, season.source.filename);
    assert.match(row.player_key, /^workbook:[1-9]\d*$/);
    assert([1, 2].includes(row.team_side));
    assert(Number.isInteger(row.source_row) && row.source_row > 1);
    assert(row.source_sheet && row.player_name && row.position && row.club_code);
    assert.equal(row.match_key, row.finals_code || `R${String(row.round_number).padStart(2, '0')}-M${row.matchup_index}`);
    if (row.finals_code) assert(row.round_number === null && row.matchup_index === null);
    const source = row.finals_code
      ? season.finals_results.find(r => r.match_code === row.finals_code)
      : season.regular_results.find(r => r.round_number === row.round_number && r.matchup_index === row.matchup_index);
    assert(source, 'Player refers to an unknown game');
    assert.equal(FINALS_TEAM_NAMES[row.coach_id], source[`coach_${row.team_side}_name`]);
    const weeks = { QF: 1, EF: 1, SF1: 2, SF2: 2, PF: 3, GF: 4 };
    assert.equal(row.afl_round, row.finals_code ? 20 + weeks[row.finals_code] : source.afl_round);
    assert(!seen.has(rowKey(row)), 'Duplicate player appearance');
    seen.add(rowKey(row));
    assert.equal(row.counts_to_total, row.selection_marker === 'X');
    assert.equal(row.contribution, row.counts_to_total ? row.points : 0);
    assert(Number.isInteger(row.contribution));
    for (const field of stats) assert(row[field] === null || (Number.isInteger(row[field]) && row[field] >= 0), field);
    assert(row.points === null || Number.isInteger(row.points));
    if (row.counts_to_total) assert(stats.every(field => row[field] !== null) && row.points !== null);
    if (stats.every(field => row[field] !== null)) {
      assert.equal(row.d, row.k + row.hb);
      if (row.points !== null) assert.equal(row.points, row.d * 3 + row.m * 4 + row.g * 6 + row.b + row.t * 4 + row.ho + row.ff - row.fa);
    }
    const key = `${row.match_key}/${row.team_side}`;
    if (!groups.has(key)) groups.set(key, { rows: [], score: source[`coach_${row.team_side}_score`] });
    groups.get(key).rows.push(row);
  }
  assert.equal(groups.size, 124);
  for (const [key, group] of groups) {
    assert.equal(group.rows.length, 46, `${key}: incomplete squad`);
    assert.equal(new Set(group.rows.map(r => r.source_row)).size, 46);
    assert.equal(group.rows.reduce((total, r) => total + r.contribution, 0), group.score, `${key}: score mismatch`);
  }
  assert.equal(rows.filter(r => r.counts_to_total).length, 2229);
  return { games: groups.size / 2, rows: rows.length, scoring_rows: 2229, source_sha256: season.source.sha256 };
}

async function main() {
  const year = Number(process.argv[2]);
  assert.equal(year, 2024, 'Only reviewed 2024 input is enabled');
  assert(process.argv.slice(3).every(arg => arg === '--apply'), 'Unknown argument');
  const apply = process.argv.includes('--apply');
  const root = fileURLToPath(new URL('../', import.meta.url));
  const read = name => JSON.parse(fs.readFileSync(path.join(root, 'data/history', name), 'utf8'));
  const season = read(`${year}.json`);
  const rows = read(`${year}-player-stat-rows.json`);
  const env = { ...process.env };
  const envPath = path.join(root, '.env.local');
  for (const line of (fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '').split(/\r?\n/)) {
    const match = line.match(/^([A-Z_]+)=(.*)$/);
    if (match && !env[match[1]]) env[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, '');
  }
  assert(env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY, 'Supabase credentials required');
  async function request(endpoint, method = 'GET', body) {
    const response = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${endpoint}`, {
      method, headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Supabase ${method} ${response.status}: ${text}`);
    return text ? JSON.parse(text) : null;
  }
  async function all(table, filter = '') {
    const result = [];
    for (let offset = 0; ; offset += 1000) {
      const page = await request(`${table}?select=*&${filter}&limit=1000&offset=${offset}&order=${table === 'app_settings' ? 'environment' : table === 'competition_seasons' ? 'environment,season_year' : 'id'}`);
      result.push(...page);
      if (page.length < 1000) return result;
    }
  }
  async function protectedSnapshot() {
    const tables = ['app_settings', 'competition_seasons', 'super8_match_results', 'finals_results', 'season_archives'];
    return Object.fromEntries(await Promise.all(tables.map(async table => [table, digest(await all(table))])));
  }
  const filter = `environment=eq.production&season_year=eq.${year}`;
  const [regular, finals, seasons, schema] = await Promise.all([
    all('super8_match_results', filter), all('finals_results', filter), all('competition_seasons', filter), request(''),
  ]);
  assert.equal(seasons.length, 1);
  assert.equal(seasons[0].status, 'archived');
  const report = validateRows(rows, season, regular, finals);
  console.log('Validated against live results:', JSON.stringify(report));
  const table = 'historical_match_player_stats';
  if (!schema.definitions?.[table] || !schema.paths?.['/rpc/import_historical_match_player_stats']) {
    assert(!apply, 'Apply migration 202612120001_add_historical_match_player_stats.sql before importing');
    console.log('Dry-run passed. Migration is not installed; no data written.');
    return;
  }
  const existing = await all(table, filter);
  if (existing.length) assert.deepEqual(sortedRows(existing), sortedRows(rows), 'Existing data differs; review required');
  if (!apply) {
    console.log(`Dry-run passed. ${existing.length ? 'Identical records already present' : `${rows.length} rows ready to insert`}. No data written.`);
    return;
  }
  const before = await protectedSnapshot();
  const otherStatsBefore = digest(await all(table, `or=(environment.neq.production,season_year.neq.${year})`));
  const output = path.join(root, 'outputs', `history-${year}`);
  fs.mkdirSync(output, { recursive: true });
  const receiptPath = path.join(output, `player-import-${Date.now()}.json`);
  const receipt = { ...report, payload_sha256: digest(sortedRows(rows)), protected_before: before, status: 'prepared' };
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
  // One RPC = one PostgreSQL transaction. No row updates, deletes or lock changes.
  receipt.result = await request('rpc/import_historical_match_player_stats', 'POST', {
    p_environment: 'production', p_season_year: year, p_source_sha256: season.source.sha256, p_rows: rows,
  });
  receipt.status = 'imported-awaiting-readback';
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
  const actual = await all(table, filter);
  assert.deepEqual(sortedRows(actual), sortedRows(rows), 'Database readback differs');
  validateRows(actual, season, regular, finals);
  assert.deepEqual(await protectedSnapshot(), before, 'Existing results, seasons, archives or settings changed');
  assert.equal(digest(await all(table, `or=(environment.neq.production,season_year.neq.${year})`)), otherStatsBefore);
  receipt.status = 'verified';
  receipt.verified_at = new Date().toISOString();
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
  console.log('Import verified:', JSON.stringify(receipt.result));
  console.log(`Receipt: ${receiptPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
