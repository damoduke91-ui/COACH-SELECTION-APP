// Usage: node --use-system-ca tools/import-historical-season.mjs 2024 [--apply]
// Import a verified historical season without changing the controlled active season.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { buildFinalsBracket, FINALS_TEAM_NAMES } from "../lib/finals.ts";
import { buildLadderStandings } from "../lib/ladder.ts";

const seasonYear = Number(process.argv[2]);
assert([2024, 2025].includes(seasonYear), "Supported workbook seasons: 2024 or 2025");
const source = JSON.parse(fs.readFileSync(new URL(`../data/history/${seasonYear}.json`, import.meta.url), "utf8"));
assert.equal(source.season_year, seasonYear);
assert.equal(source.regular_results.length, 56);
assert.equal(source.finals_results.length, 6);
const ladder = buildLadderStandings(source.regular_results);
assert.deepEqual(ladder.map(({ percentage, ...row }) => row), source.ladder);
const bracket = buildFinalsBracket(source.regular_results, source.finals_results);
for (const match of bracket.matches) {
  const expected = source.finals_results.find(row => row.match_code === match.code);
  assert.equal(match.home?.name, expected.coach_1_name);
  assert.equal(match.away?.name, expected.coach_2_name);
  assert.equal(match.complete, true);
}
assert.equal(bracket.premier?.name, source.premier_name);
const ids = Object.fromEntries(Object.entries(FINALS_TEAM_NAMES).map(([id, name]) => [name, Number(id)]));
const scope = { environment: "production", season_year: seasonYear };
const regular = source.regular_results.map(row => ({ ...scope, ...row,
  coach_1_id: ids[row.coach_1_name], coach_2_id: ids[row.coach_2_name], score_source: "csv" }));
assert(regular.every(row => row.coach_1_id && row.coach_2_id));
const finals = source.finals_results.map(({ match_code, coach_1_score, coach_2_score }) =>
  ({ ...scope, match_code, coach_1_score, coach_2_score }));
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const digest = value => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const checksum = digest(source);
console.log(`Validated 56 results, all ladder totals, six finals pairings and ${source.premier_name} as premier.`);

const env = { ...process.env };
for (const line of (fs.existsSync(".env.local") ? fs.readFileSync(".env.local", "utf8") : "").split(/\r?\n/)) {
  const match = line.match(/^([A-Z_]+)=(.*)$/);
  if (match && !env[match[1]]) env[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, "");
}
assert(env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY, "Database credentials required");
async function request(table, query = "", method = "GET", body) {
  const response = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${table}?${query}`, {
    method, headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "application/json",
      Prefer: "return=representation" }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${table} ${method}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : [];
}
async function readAll(table, query) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await request(table, `${query}&limit=1000&offset=${offset}`);
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}
const filter = `environment=eq.production&season_year=eq.${seasonYear}`;
const protectedTables = ["competition_seasons", "super8_match_results", "finals_results", "season_archives"];
async function protectedSnapshot() {
  const output = { app_settings: await readAll("app_settings", "select=*&order=environment") };
  for (const table of protectedTables) {
    output[table] = await readAll(table, `select=*&season_year=neq.${seasonYear}&order=season_year`);
    output[table].sort((a, b) => JSON.stringify(canonical(a)).localeCompare(JSON.stringify(canonical(b))));
  }
  return output;
}
const before = await protectedSnapshot();
assert(before.app_settings.some(row => row.environment === "production" && row.season_year > seasonYear),
  "The requested year must be a historical season");
// Verify the stable coach IDs against existing production results.
for (const row of before.super8_match_results.filter(row => row.environment === "production")) {
  for (const side of [1, 2]) if (ids[row[`coach_${side}_name`]]) {
    assert.equal(row[`coach_${side}_id`], ids[row[`coach_${side}_name`]]);
  }
}
let seasons = await request("competition_seasons", `select=*&${filter}`);
const current = seasons[0];
assert(!current || ["draft", "archived"].includes(current.status), "Existing season requires review");
async function reconcile(table, expected, key, write) {
  const actual = await readAll(table, `select=*&${filter}`);
  assert(actual.length <= expected.length, `${table}: unexpected extra rows`);
  const missing = [];
  for (const row of expected) {
    const found = actual.filter(item => key(item) === key(row));
    assert(found.length <= 1, `${table}: duplicate row`);
    if (!found.length) missing.push(row);
    else for (const field of Object.keys(row)) assert.deepEqual(found[0][field], row[field], `${table}: ${key(row)} ${field}`);
  }
  for (const row of actual) assert(expected.some(item => key(item) === key(row)), `${table}: unexpected row`);
  if (write && missing.length) {
    assert(!current || current.status === "draft", "Cannot extend a locked season");
    await request(table, "", "POST", missing);
    await reconcile(table, expected, key, false);
  }
  return missing.length;
}
const regularKey = row => `${row.round_number}/${row.matchup_index}`;
const finalsKey = row => row.match_code;
const missingRegular = await reconcile("super8_match_results", regular, regularKey, false);
const missingFinals = await reconcile("finals_results", finals, finalsKey, false);
const archives = await request("season_archives", `select=*&${filter}`);
assert(archives.length <= 1);
if (archives.length) {
  assert.equal(archives[0].checksum, checksum);
  assert.deepEqual(archives[0].payload, source);
}
console.log(`Database preflight: ${missingRegular} regular matches and ${missingFinals} finals to add; active season preserved.`);
if (!process.argv.includes("--apply")) {
  console.log("Dry run only. Pass --apply to import.");
} else {
  fs.mkdirSync(`outputs/history-${seasonYear}`, { recursive: true });
  const receiptPath = `outputs/history-${seasonYear}/import-${Date.now()}.json`;
  const receipt = { source_checksum: checksum, before_sha256: digest(before), status: "started" };
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
  if (!current) await request("competition_seasons", "", "POST", [{ ...scope, status: "draft" }]);
  await reconcile("super8_match_results", regular, regularKey, true);
  await reconcile("finals_results", finals, finalsKey, true);
  assert.equal(await reconcile("super8_match_results", regular, regularKey, false), 0);
  assert.equal(await reconcile("finals_results", finals, finalsKey, false), 0);
  // This is a historical backfill, not a closeout of the controlled active season.
  // Retain the workbook provenance and verified snapshot before locking the season.
  if (!archives.length) await request("season_archives", "", "POST", [{ ...scope, archive_version: 1,
    payload: source, source_row_counts: { super8_match_results: 56, finals_results: 6 }, checksum }]);
  if (current?.status !== "archived") {
    const now = new Date().toISOString();
    const updated = await request("competition_seasons", `${filter}&status=eq.draft`, "PATCH", {
      status: "archived", premier_name: source.premier_name, premier_coach_id: ids[source.premier_name],
      archived_at: now, locked_at: now, updated_at: now,
    });
    assert.equal(updated.length, 1, "Historical season was not locked");
  }
  seasons = await request("competition_seasons", `select=*&${filter}`);
  assert.equal(seasons[0]?.status, "archived");
  assert.equal(seasons[0]?.premier_name, source.premier_name);
  assert(seasons[0]?.locked_at);
  const stored = await request("season_archives", `select=*&${filter}`);
  assert.equal(stored.length, 1);
  assert.equal(digest(stored[0].payload), checksum);
  const after = await protectedSnapshot();
  assert.deepEqual(after, before, "Other seasons or app settings changed during import; review required");
  Object.assign(receipt, { status: "verified", after_sha256: digest(after), season: seasons[0],
    regular_results: 56, finals_results: 6, archive_checksum: checksum });
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + "\n");
  console.log(`${seasonYear} imported and locked. Other seasons/settings unchanged. Receipt: ${receiptPath}`);
}
