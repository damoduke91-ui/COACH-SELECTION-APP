import test from "node:test";
import assert from "node:assert/strict";
import { roundOne,type Snapshot } from "../lib/roundOne.ts";
import { COACH_PLAYER_POOLS } from "../lib/playersByCoach.ts";
import { review } from "../lib/draftImport.ts";
import { fixtureRows,generateFixture } from "../lib/draftFixture.ts";

function setup():Snapshot {
  const coaches=Object.keys(COACH_PLAYER_POOLS).map((coach_name,i)=>({coach_name,coach_id:i+1,team_name:coach_name}));
  const picks=coaches.flatMap(c=>Object.entries(COACH_PLAYER_POOLS[c.coach_name]).flatMap(([pos,players])=>
    players.map(p=>({...p,pos}))).map((p,i)=>({...p,pick:i*8+c.coach_id,coach:c.coach_id,label:c.coach_name})));
  const mapping=Object.fromEntries(coaches.map(c=>[c.coach_id,c.coach_id]));
  const draft={picks,mapping,pools:review(picks,coaches,mapping).pools,source:"final.xlsx"};
  const fixtures=fixtureRows(generateFixture(picks,coaches,mapping)!,"preview");
  const codes="BRI COL NM CAR FRE ADE GWS WCE GCS RIC PTA MEL ESS SYD WBU STK GEE HAW".split(" ");
  const time="2027-03-25T08:50:00Z";
  const games=codes.slice(0,9).map((c,i)=>({afl_round:2,afl_match_id:i+1,home_app_team_code:c,
    away_app_team_code:codes[i+9],utc_start_time:time,status:"SCHEDULED"}));
  return {env:"preview",active:true,registrations:coaches.map(()=>null),coaches,games,draft,fixtures,
    list:{players:picks,revision:1},settings:{current_afl_round:2,current_super8_round:1,
      lockout_enabled:true,lockout_at:time,team_lockout:false},stats:[],teams:[]};
}
const state=(s:Snapshot,name:string)=>roundOne(s).checks.find(c=>c.title===name)?.state;

test("stored squads, player ownership and both sides of the draw must match",()=>{
  const s=setup();
  for(const title of ["Draft squads","Player ownership","Super 8 fixture"]) assert.equal(state(s,title),"Ready");
  s.fixtures.reverse();
  assert.equal(state(s,"Super 8 fixture"),"Review");
  s.draft!.picks[0]=s.draft!.picks[1];
  assert.equal(state(s,"Player ownership"),"Review");
  assert.equal(state(s,"Draft squads"),"Review");
});
test("observation week, incomplete schedule and manual locks cannot pass first bounce",()=>{
  const s=setup();
  const title="First-bounce lockout";
  assert.equal(state(s,title),"Ready");
  s.settings.current_afl_round=1;
  assert.equal(state(s,title),"Review");
  s.settings.lockout_enabled=false;
  assert.equal(state(s,title),"Pending");
  s.settings.team_lockout=true;
  assert.equal(state(s,title),"Review");
  s.games.pop();
  assert.equal(roundOne(s).first,null);
});
test("no draft or lists stays pending, stats alone never certify scoring",()=>{
  const s=setup();
  s.list=null; s.draft=null; s.fixtures=[];
  s.stats=[{afl_team_code:"BRI",player_name:"Example",af:88}];
  assert.equal(state(s,"Observation week scoring"),"Review");
  for(const title of ["Draft squads","Player ownership","Super 8 fixture","AFL Round 2 team lists"])
    assert.equal(state(s,title),"Pending");
});
