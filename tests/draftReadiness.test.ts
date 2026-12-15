import test from "node:test";
import assert from "node:assert/strict";
import {parseList,compareList} from "../lib/draftReadiness.ts";

const players=Array.from({length:369},(_,i)=>({
  "Player No":i+1,"Player Name":"Player "+i,Club:"WB",Pos:"MID/DEF",Year:2027
}));
const pick={number:1,name:"PLAYER  0",club:"WBD",pos:"DEF/MID",pick:1,coach:1,label:"Coach"};

test("compares drafted players only and accepts equivalent clubs and positions",()=>{
  const list=parseList(players,2027);
  assert.deepEqual(compareList([pick],list),[]);
  for(const change of [{name:"Other"},{number:500},{pos:"MID"},{club:"CAR"}])
    assert.equal(compareList([{...pick,...change}],list).length,1);
});
test("rejects wrong seasons, duplicate numbers and malformed or short lists",()=>{
  assert.throws(()=>parseList(players,2028),/2028/);
  assert.throws(()=>parseList([...players,players[0]],2027),/Duplicate/);
  assert.throws(()=>parseList([{},...players],2027),/row 2/);
  assert.throws(()=>parseList(players.slice(2),2027),/368/);
});
