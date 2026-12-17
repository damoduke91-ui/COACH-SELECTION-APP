import test from "node:test";
import assert from "node:assert/strict";
import { previousList, compareSeasons, readSheet, validatePlayers } from "../lib/playerListImport.ts";

const header=["No.","Pos","Club","Player"];
const data=previousList.map(p=>[p.number,p.pos,p.club,p.name]);

test("four blocks under repeated headers and position headings parse once",()=>{
  const grid:unknown[][]=[["Super 8 Player Positions 2026"],["Key Defenders"],Array(4).fill(header).flat()];
  for(let i=0;i<data.length;i+=4) grid.push(data.slice(i,i+4).flat());
  const result=readSheet(grid,"2026 Player List","demo.xlsx");
  assert.equal(result.players.length,780);
  assert.equal(result.year,2026);
  assert.deepEqual(Object.values(compareSeasons(result.players)).flat(),[]);
  assert.throws(()=>readSheet(grid,"2027 Player List","demo.xlsx"),/season/);
});

test("single table supports year, detects duplicates, missing clubs and partial rows",()=>{
  const table=[["Player Name","Club","Pos","Player No","Year"],...previousList.map(p=>[p.name,p.club,p.pos,p.number,2027])];
  assert.equal(readSheet(table,"Sheet1","players.xlsx").year,2027);
  assert.throws(()=>readSheet(table,"Sheet1","2026 players.xlsx"),/2026/);
  assert.throws(()=>readSheet([...table,["Bad","ADE","KD"]],"Sheet1","players.xlsx"),/Incomplete/);
  assert.throws(()=>validatePlayers([...previousList,previousList[0]],2027),/Duplicate/);
  assert.throws(()=>validatePlayers([...previousList,{...previousList[0],number:2000}],2027),/Duplicate name/);
  assert.throws(()=>validatePlayers(previousList.filter(p=>p.club!=="ADE"),2027),/Missing clubs/);
  assert.throws(()=>validatePlayers([{...previousList[0],club:"XXX"},...previousList.slice(1)],2027),/Unknown club/);
});

test("renumbering is separate from new and missing names",()=>{
  const changes=compareSeasons([{...previousList[0],number:999,club:"GEE",pos:"MID"},
    {...previousList[1],name:"New player"},...previousList.slice(2)]);
  for(const category of ["Club changes","Position changes","Number changes","New names","Missing from list"])
    assert.equal(changes[category].length,1);
});

test("renaming a 2026 workbook cannot promote its contents to the live season",()=>{
  const grid=[["Super 8 Player Positions 2026"],header,...data];
  assert.equal(readSheet(grid,"Player List","2027 players.xlsx").year,2026);
  assert.throws(()=>readSheet(grid,"2027 Player List","2027 players.xlsx"),/season/);
});
