import test from "node:test";
import assert from "node:assert/strict";
import { COACH_PLAYER_POOLS } from "../lib/playersByCoach.ts";
import { parsePicks,review } from "../lib/draftImport.ts";
import { loadDraftPools } from "../lib/loadDraftPools.ts";
import * as x from "xlsx";

const coaches = Object.keys(COACH_PLAYER_POOLS).map((name,i)=>({coach_name:name,coach_id:i+1,team_name:name}));
const mapping = Object.fromEntries(coaches.map(c=>[c.coach_id+10,c.coach_id]));
const rows = coaches.flatMap(c=>Object.entries(COACH_PLAYER_POOLS[c.coach_name]).flatMap(([pos,players])=>
  players.map(p=>({"Coach ID":c.coach_id+10,"Coach Name":c.coach_name,"Player No":p.number,"Player Name":p.name,Pos:pos,Club:p.club})))
  .map((p,i)=>({...p,Round:i+1,"Pick In Round":c.coach_id,"Overall Pick":i*8+c.coach_id})));

test("both spreadsheet formats reproduce all eight squads even with different draft coach IDs",()=>{
  for(const legacy of [false,true]){
    const wb=x.utils.book_new();
    const sheet=legacy?"Overall Picks":"Live Draft Result";
    x.utils.book_append_sheet(wb,x.utils.json_to_sheet(legacy?rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k.toLowerCase().replaceAll(" ","_"),v]))):rows),sheet);
    const parsed=x.read(x.write(wb,{type:"buffer",bookType:"xlsx"}));
    const result=review(parsePicks(x.utils.sheet_to_json(parsed.Sheets[sheet])),coaches,mapping);
    assert.deepEqual(result.problems,[]);
    for(const c of coaches) assert.deepEqual(result.pools[c.coach_id],COACH_PLAYER_POOLS[c.coach_name]);
  }
});
test("incomplete draft, duplicate player, duplicate coach mapping and unfillable positions block saving",()=>{
  const picks=parsePicks(rows);
  assert(review(picks.slice(1),coaches,mapping).problems.length);
  assert(review(picks,coaches,{...mapping,11:2}).problems.length);
  assert(review(picks.map((p,i)=>i===1?{...p,number:picks[0].number}:p),coaches,mapping).problems.length);
  assert(review(picks.map(p=>({...p,pos:"MID/DEF"})),coaches,mapping).problems.length);
});
test("archived 2026 does not consult active rosters",async()=>{
  assert.equal(await loadDraftPools({} as never,"production",2026),null);
});