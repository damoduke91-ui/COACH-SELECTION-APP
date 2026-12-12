// Isolated PostgreSQL/WASM test; never connects to Supabase.
// npm install --prefix outputs/history-import-test-runtime --no-save --package-lock=false --ignore-scripts @electric-sql/pglite@0.6.3
// node tests/historicalPlayerMigration.integration.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '../outputs/history-import-test-runtime/node_modules/@electric-sql/pglite/dist/index.js';
import { FINALS_TEAM_NAMES } from '../lib/finals.ts';
import { sortedRows } from '../tools/import-historical-player-stats.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`../data/history/${name}`, import.meta.url), 'utf8'));
const season = read('2024.json');
const rows = read('2024-player-stat-rows.json');
const ids = Object.fromEntries(Object.entries(FINALS_TEAM_NAMES).map(([id, name]) => [name, Number(id)]));
const db = new PGlite();
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;
    CREATE TABLE profiles (id uuid PRIMARY KEY, environment text);
    CREATE TABLE competition_seasons (environment text, season_year integer, status text,
      PRIMARY KEY (environment, season_year));
    CREATE TABLE super8_match_results (environment text, season_year integer, round_number integer,
      matchup_index integer, afl_round integer, coach_1_id integer, coach_2_id integer,
      coach_1_score numeric, coach_2_score numeric,
      UNIQUE (environment, season_year, round_number, matchup_index));
    CREATE TABLE finals_results (environment text, season_year integer, match_code text,
      coach_1_score numeric, coach_2_score numeric, UNIQUE (environment, season_year, match_code));
    GRANT SELECT ON profiles, competition_seasons TO authenticated;
    INSERT INTO competition_seasons VALUES ('production', 2024, 'archived'), ('production', 2027, 'active');
    INSERT INTO profiles VALUES ('00000000-0000-0000-0000-000000000001', 'production'),
      ('00000000-0000-0000-0000-000000000002', 'preview');
  `);
  for (const r of season.regular_results) {
    await db.query('INSERT INTO super8_match_results VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      ['production', 2024, r.round_number, r.matchup_index, r.afl_round,
        ids[r.coach_1_name], ids[r.coach_2_name], r.coach_1_score, r.coach_2_score]);
  }
  for (const r of season.finals_results) {
    await db.query('INSERT INTO finals_results VALUES ($1,$2,$3,$4,$5)',
      ['production', 2024, r.match_code, r.coach_1_score, r.coach_2_score]);
  }
  await db.exec(fs.readFileSync(new URL('../supabase/migrations/202612120001_add_historical_match_player_stats.sql', import.meta.url), 'utf8'));
  const invoke = payload => db.query('SELECT import_historical_match_player_stats($1,$2,$3,$4::jsonb) AS result',
    ['production', 2024, season.source.sha256, JSON.stringify(payload)]);
  const count = async () => Number((await db.query('SELECT count(*) AS count FROM historical_match_player_stats')).rows[0].count);
  const badScore = structuredClone(rows);
  const scorer = badScore.find(r => r.counts_to_total);
  scorer.k++; scorer.d++; scorer.points += 3; scorer.contribution += 3;
  await assert.rejects(invoke(badScore), /score does not match/);
  assert.equal(await count(), 0, 'Failed import must roll back every inserted row');
  await assert.rejects(invoke(rows.filter(r => r.match_key !== 'GF')), /Incomplete season/);
  assert.equal(await count(), 0);
  const duplicate = [...rows, rows[0]];
  await assert.rejects(invoke(duplicate), /duplicate key/);
  assert.equal(await count(), 0);
  const mixed = structuredClone(rows); mixed[0].season_year = 2025;
  await assert.rejects(invoke(mixed), /Mixed scope/);
  const wrongCoach = structuredClone(rows); wrongCoach[0].coach_id = 8;
  await assert.rejects(invoke(wrongCoach), /exactly two distinct teams/);
  assert.equal(await count(), 0);
  await db.exec('SET ROLE authenticated');
  await assert.rejects(invoke(rows), /permission denied/);
  await db.exec('RESET ROLE; SET ROLE service_role');
  const result = (await invoke(rows)).rows[0].result;
  assert.equal(result.inserted, 5704);
  assert.equal(result.games, 62);
  const actual = (await db.query('SELECT * FROM historical_match_player_stats')).rows;
  assert.deepEqual(sortedRows(actual), sortedRows(rows));
  assert.equal((await invoke(rows)).rows[0].result.inserted, 0, 'Identical rerun must be a no-op');
  await assert.rejects(invoke(badScore), /Existing historical stats differ/);
  await assert.rejects(db.query('DELETE FROM historical_match_player_stats'), /permission denied/);
  await db.exec('RESET ROLE; SET ROLE anon');
  await assert.rejects(db.query('SELECT * FROM historical_match_player_stats'), /permission denied/);
  await db.exec("RESET ROLE; SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'");
  assert.equal(await count(), 5704, 'Production coach can read production archive');
  await db.exec("SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002'");
  assert.equal(await count(), 0, 'Preview member cannot read production archive');
  await db.exec('RESET ROLE');
  // SQL Editor application can precede the repository migration runner.
  await db.exec(fs.readFileSync(new URL('../supabase/migrations/202612120001_add_historical_match_player_stats.sql', import.meta.url), 'utf8'));
  assert.equal(await count(), 5704);
  assert.equal((await db.query("SELECT status FROM competition_seasons WHERE season_year=2024")).rows[0].status, 'archived');
  assert.equal((await db.query("SELECT status FROM competition_seasons WHERE season_year=2027")).rows[0].status, 'active');
  console.log('PASS: migration, 5704-row atomic load, exact readback, idempotence, conflict rejection, rollback and role isolation.');
} finally {
  await db.close();
}
