import test from "node:test";
import assert from "node:assert/strict";
import { fixtureLabels, type AflFixtureRow } from "../lib/fixtureLabels.ts";

const game: AflFixtureRow = {
  season_year: 2027, afl_round: 1, status: "SCHEDULED",
  home_app_team_code: "SYD", away_app_team_code: "GEE",
  home_team_name: "Sydney Swans", away_team_name: "Geelong Cats",
  venue: "SCG", utc_start_time: "2027-03-17T08:30:00Z",
};

test("scheduled games retain Sydney time and both opponent labels", () => {
  const labels = fixtureLabels([game], 2027, 1);
  assert.match(labels.get("SYD")!, /vs Geelong Cats • SCG • Wed, 17 Mar, 7:30\s*pm/i);
  assert.match(labels.get("GEE")!, /^vs Sydney Swans • SCG/);
  assert.equal(fixtureLabels([game], 2027, 2).size, 0);
  assert.equal(fixtureLabels([game], 2026, 1).size, 0);
});

test("provisional, absent and invalid times are never shown as confirmed", () => {
  for (const row of [{...game, status:"PLACEHOLDER"}, {...game, utc_start_time:null},
    {...game, utc_start_time:"invalid"}]) {
    const labels = fixtureLabels([row], 2027, 1);
    assert.equal(labels.get("SYD"), "vs Geelong Cats • SCG • Time TBC");
    assert.equal(labels.get("GEE"), "vs Sydney Swans • SCG • Time TBC");
  }
});

test("only verified byes appear, with a complete round and no conflicting games", () => {
  const rows = ["SYD GEE","CAR COL","ESS FRE","GWS HAW","MEL NM","PTA STK","WBU WCE"]
    .map(pair => {
      const [home_app_team_code, away_app_team_code] = pair.split(" ");
      return {...game, afl_round:11, home_app_team_code, away_app_team_code};
    });
  const labels = fixtureLabels(rows, 2027, 11);
  assert.equal(labels.size, 18);
  for (const club of ["ADE","BRI","GCS","RIC"]) assert.equal(labels.get(club), "BYE");
  for (const games of [[],rows.slice(1),[rows[1],...rows.slice(1)],
    [{...rows[0],home_app_team_code:"ADE"},...rows.slice(1)]]) {
    assert.equal(fixtureLabels(games, 2027, 11).has("RIC"), false);
  }
  assert.equal(fixtureLabels(rows.map(row=>({...row,season_year:2026})),2026,11).has("ADE"),false);
});
