import assert from "node:assert/strict";
import test from "node:test";
import { availabilityForRound, type TeamListRow } from "../lib/playerAvailability.ts";

const rows: TeamListRow[] = Array.from({length:26}, (_,i)=>({
  player_name:"Player "+i, round:1, afl_team:"Sydney Swans",
  role1:"",role2:i>=18?"INT":""
}));

test("an unannounced club, incomplete list or wrong round never shows red",()=>{
  for(const list of [[], rows.slice(0,19), rows.map(p=>({...p,round:26}))]){
    const view=availabilityForRound(list,1);
    assert.equal(view.count,0);
    assert.equal(view.status("Player 0","SYD"),"Awaiting team");
  }
  const view=availabilityForRound(rows,1);
  assert.equal(view.count,1);
  assert.equal(view.status("Player 0","GEE"),"Awaiting team");
  assert.equal(view.status("Absent","SYD"),"Not Playing");
  assert.equal(view.status("Player 0","SYD"),"Playing");
  assert.equal(view.status("Player 21","SYD"),"Extended Interchange");
});

test("club and name aliases work and final teams replace the extended bench",()=>{
  const final=rows.map((p,i)=>({...p,afl_team:"Brisbane Lions",role2:i>=23?"EMERG":p.role2}));
  final[0].player_name="Nicholas Madden";
  const view=availabilityForRound(final,1);
  assert.equal(view.status("Nick Madden","BRL"),"Playing");
  assert.equal(view.status("Player 20","BRI"),"Playing");
  assert.equal(view.status("Player 24","BRI"),"Emergency");
  assert.equal(view.status("Player 0","BRI"),"Not Playing");
});