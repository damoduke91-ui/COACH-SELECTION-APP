import test from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fullFixtureCheck, planFixtureChanges, refreshScheduledGames } from "../lib/aflScheduleRefresh.ts";
import { fixtureLabels } from "../lib/fixtureLabels.ts";

const at = "2027-06-22T04:00:05Z";
const stored = {
  afl_round: 17, afl_match_id: 9218, afl_match_provider_id: "CD_M20270141702",
  home_team_provider_id: "home", away_team_provider_id: "away",
  status: "PLACEHOLDER", venue: "MCG", utc_start_time: "2027-07-05T02:00:00Z", updated_at: at,
};
const confirmed = {
  id: 9218, providerId: stored.afl_match_provider_id, round: { roundNumber: 17 },
  home: { team: { providerId: "home" } }, away: { team: { providerId: "away" } },
  status: "SCHEDULED", venue: { name: "Marvel Stadium" }, utcStartTime: "2027-07-02T09:30:00.000+0000",
};

test("full-season check uses one five-minute slot each hour for 2027", () => {
  assert.equal(fullFixtureCheck(2027, at), true);
  assert.equal(fullFixtureCheck(2027, "2027-06-22T04:05:00Z"), false);
  assert.equal(fullFixtureCheck(2026, at), false);
});

test("confirmation updates time and venue together and repeat checks do nothing", () => {
  const [{patch}] = planFixtureChanges([stored], [confirmed], 2027);
  assert.deepEqual(patch, {status:"SCHEDULED", venue:"Marvel Stadium", utc_start_time:"2027-07-02T09:30:00.000Z"});
  const saved = {...stored, ...patch};
  assert.deepEqual(planFixtureChanges([saved], [confirmed], 2027), []);
  assert.equal(planFixtureChanges([saved], [{...confirmed,venue:{name:"MCG"}}], 2027).length, 1);
  assert.equal(planFixtureChanges([stored], [{...confirmed,venue:null}], 2027)[0].patch.venue, "MCG");
  const labels = fixtureLabels([{...saved, season_year:2027, home_app_team_code:"COL",
    away_app_team_code:"BRI", home_team_name:"Collingwood", away_team_name:"Brisbane Lions"}], 2027, 17);
  assert.match(labels.get("COL")!, /Brisbane Lions • Marvel Stadium • Fri, 2 July?, 7:30\s*pm/i);
});

test("placeholders, live or completed games cannot overwrite confirmed times", () => {
  for (const status of ["PLACEHOLDER","LIVE","CONCLUDED"]) {
    assert.deepEqual(planFixtureChanges([{...stored,status:"SCHEDULED"}], [{...confirmed,status}], 2027), []);
  }
  for (const status of ["LIVE","CONCLUDED","POST_GAME"]) {
    assert.deepEqual(planFixtureChanges([{...stored,status}], [confirmed], 2027), []);
  }
});

test("rejects missing, duplicated, mismatched or incorrectly dated games before writing", () => {
  for (const feed of [[], [confirmed,confirmed], ...[
    {providerId:"other"}, {round:{roundNumber:18}}, {home:confirmed.away},
    {utcStartTime:"2026-07-02T09:30:00Z"}, {utcStartTime:"2027-02-30T09:30:00Z"}, {utcStartTime:null}, {utcStartTime:"2027-07-01"},
  ].map(change=>[{...confirmed,...change}])]) {
    assert.throws(()=>planFixtureChanges([stored], feed, 2027));
  }
});

test("only updates matching unfinalised records with the original status and timestamp", async () => {
  const filters: Record<string,unknown> = {};
  const writes: unknown[] = [];
  const query = {
    select: () => writes.length ? {data:[{afl_match_id:9218}]} : query,
    eq(key:string, value:unknown) { if(writes.length) filters[key]=value; return query; },
    is(key:string, value:unknown) { if(writes.length) filters[key]=value; return query; },
    in: () => query, gte: () => query, lte: () => ({data:[stored]}),
    update(payload:unknown) { writes.push(payload); return query; },
  };
  const db = {from(table:string) { assert.equal(table,"afl_matches"); return query; }} as unknown as SupabaseClient;
  assert.equal(await refreshScheduledGames(db,"preview",2027,1,[confirmed],at,true),1);
  assert.equal(writes.length,1);
  assert.deepEqual(filters,{environment:"preview",season_year:2027,afl_round:17,afl_match_id:9218,
    afl_match_provider_id:stored.afl_match_provider_id,status:"PLACEHOLDER",updated_at:at,final_imported_at:null});
});
