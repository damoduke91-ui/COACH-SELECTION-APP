import test from "node:test";
import assert from "node:assert/strict";
import { generateFixture, fixtureRows } from "../lib/draftFixture.ts";

const order=[3,7,4,5,1,8,2,6];
const coaches=order.map(id=>({coach_id:id,coach_name:"Coach "+id,team_name:"Team "+id}));
const mapping=Object.fromEntries(order.map(id=>[id+10,id]));
const picks=order.map((id,i)=>({pick:i+1,coach:id+10,label:"",number:i,name:"",club:"",pos:""})).reverse();

test("2027 follows overall pick and coach mapping, including reverse fixtures and bye break",()=>{
  const fixture=generateFixture(picks,coaches.slice().reverse(),mapping);
  assert.ok(fixture);
  assert.deepEqual(fixture.order,coaches);
  assert.deepEqual(fixture.rounds.map(r=>r.afl),[2,3,4,5,6,7,8,9,10,16,17,18,19,20]);
  const games=fixture.rounds.flatMap(r=>r.games);
  assert.equal(new Set(games.map(g=>g.home.coach_id+"-"+g.away.coach_id)).size,56);
  const rows=fixtureRows(fixture,"preview");
  assert.equal(rows.length,112);
  assert.equal(new Set(rows.map(r=>r.competition_round+"-"+r.coach_id)).size,112);
  assert.equal(rows[0].coach_name,"Team 3");
  assert.equal(rows[1].coach_name,"Team 7");
  for(const [i,r] of rows.entries()){
    assert.equal(r.opponent_coach_id,rows[i^1].coach_id);
    assert.notEqual(r.coach_id,r.opponent_coach_id);
  }
});
test("missing, duplicate or unmapped first picks prevent generation",()=>{
  assert.equal(generateFixture(picks.slice(1),coaches,mapping),null);
  assert.equal(generateFixture([...picks,picks[0]],coaches,mapping),null);
  assert.equal(generateFixture(picks,coaches,{}),null);
  assert.equal(generateFixture(picks,coaches,{...mapping,13:7}),null);
});
