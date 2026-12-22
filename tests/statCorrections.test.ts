import test from "node:test";
import assert from "node:assert/strict";
import { dueCorrections,compareSnapshot } from "../lib/statCorrections.ts";
import type { AflPlayerRoundStatUpsertRow } from "../lib/aflLiveStats.ts";

const game={season_year:2027,afl_round:3,final_imported_at:"2027-04-03T11:00:00Z",last_polled_at:null};
test("one hour, next Melbourne morning across DST and Tuesday after the last game",()=>{
  const due=(time:string,last:string|null=null,n=1)=>dueCorrections(Array.from({length:n},()=>({...game,last_polled_at:last})),Date.parse(time)).length;
  assert.equal(due("2027-04-03T11:59Z"),0);
  assert.equal(due("2027-04-03T12:00Z"),1);
  assert.equal(due("2027-04-03T22:59Z","2027-04-03T12:00Z"),0);
  assert.equal(due("2027-04-03T23:00Z","2027-04-03T12:00Z"),1);
  assert.equal(due("2027-04-05T23:00Z","2027-04-03T23:00Z",8),0);
  assert.equal(due("2027-04-05T23:00Z","2027-04-03T23:00Z",9),2);
  assert.equal(due("2027-04-06T01:00Z","2027-04-05T23:00Z",9),0);
});
test("Monday finish, prior round, catch-up and season isolation",()=>{
  const last="2027-03-29T08:00:00Z";
  const early={...game,afl_round:2,final_imported_at:"2027-03-25T12:00Z",last_polled_at:"2027-03-26T00:00Z"};
  const games=[...Array(8).fill(early),{...early,final_imported_at:last,last_polled_at:"2027-03-29T09:00Z"}];
  assert.equal(dueCorrections(games,Date.parse("2027-03-29T21:59Z")).length,0);
  assert.equal(dueCorrections(games,Date.parse("2027-03-29T22:00Z")).length,2);
  assert.equal(dueCorrections([{...game,season_year:2026},{...game,final_imported_at:null}],Date.parse("2027-05-01")).length,0);
});
test("ignore ordering and timestamps, reject incomplete or duplicated players",()=>{
  const a={afl_team_code:"ADE",player_name:"A",k:5} as AflPlayerRoundStatUpsertRow;
  const b={...a,player_name:"B"};
  assert.equal(compareSnapshot([a,b],[b,{...a,imported_at:"later"}]),0);
  assert.equal(compareSnapshot([a,b],[b,{...a,k:6}]),1);
  for(const bad of [[a],[a,a],[a,{...b,afl_team_code:"CAR"}]]) assert.throws(()=>compareSnapshot([a,b],bad));
});
