import { parseList, type ListedPlayer } from "./draftReadiness.ts";
import { PLAYERS } from "./players.ts";

export type SavedList = { revision:number; players:ListedPlayer[]; source:string; imported_at:string };
export const previousList = Object.entries(PLAYERS).flatMap(([pos, players]) =>
  players.map(player => ({...player, pos})));
const aliases: Record<string,string> = {BRL:"BRI",NTH:"NM",WB:"WBU",WBD:"WBU",PA:"PTA",GC:"GCS"};
const club = (v:string) => aliases[v] ?? v;
const key = (name:string) => name.toLowerCase().trim().replace(/\s+/g," ");
const clubs = new Set(previousList.map(p=>club(p.club)));
const headings = /^(key defenders|key forwards|defenders|midfielders|forwards|rucks)$/i;

export function readSheet(grid:unknown[][], sheet:string, file:string) {
  const text = (v:unknown) => String(v??"").trim();
  const header = (v:unknown) => text(v).toLowerCase().replace(/[ ._]/g,"");
  const years = new Set<number>();
  function detect(s:string) {
    for(const match of s.matchAll(/(?:^|\D)(20\d\d)(?!\d)/g)) years.add(Number(match[1]));
  }
  detect(sheet);
  const title = text(grid[0]?.[0]);
  if (/player|super 8/i.test(title)) detect(title);
  const rows:Record<string,unknown>[]=[];
  let blocks:Record<string,number>[]=[];
  for(const [i,row] of grid.entries()) {
    const fields=Array.from(row,header);
    const starts=fields.flatMap((v,j)=>["no","number","playerno","playernumber"].includes(v)?[j]:[]);
    if(starts.length && fields.includes("club") && fields.some(v=>["player","name","playername"].includes(v))) {
      blocks=starts.map((start,j)=>{
        const left=starts.length===1?0:start;
        const block=fields.slice(left,starts[j+1]);
        const index=(...names:string[])=>{
          const k=block.findIndex(v=>names.includes(v));
          return k<0?-1:k+left;
        };
        const pos=index("pos","position");
        if(pos<0) throw Error("Missing position column on row "+(i+1)+".");
        return {number:start,name:index("player","playername","name"),club:index("club"),pos,year:index("year","season")};
      });
      continue;
    }
    for(const block of blocks){
      const values=Object.fromEntries(Object.entries(block).map(([k,j])=>[k,text(row[j])]));
      const {number,name,club:team,pos,year}=values;
      if(!number && !name && !team && !pos) continue;
      if(headings.test(number) && !name && !team && !pos) continue;
      if(!number || !name || !team || !pos) throw Error("Incomplete player on row "+(i+1)+" near column "+(block.number+1)+".");
      if(year) years.add(Number(year));
      rows.push({number,name,club:team,pos});
    }
  }
  if(!blocks.length) throw Error("Choose a sheet with No., Pos, Club and Player columns.");
  if(years.size!==1 || ![2026,2027].includes([...years][0]))
    throw Error("Identify one season (2026 or 2027) in the sheet name, title or Year column.");
  const year=[...years][0];
  if(year===2027 && /2026/.test(file)) throw Error("The file name says 2026. Check the season.");
  return {year,players:validatePlayers(rows,year)};
}

export function validatePlayers(rows:Record<string,unknown>[],year:number) {
  const players=parseList(rows,year);
  const names=new Set<string>(), seen=new Set<string>();
  for(const p of players){
    if(names.has(key(p.name))) throw Error("Duplicate name: "+p.name+". Check both player numbers.");
    names.add(key(p.name));
    if(!clubs.has(club(p.club))) throw Error("Unknown club "+p.club+" for "+p.name+".");
    seen.add(club(p.club));
    if(new Set(p.pos.split("/")).size!==p.pos.split("/").length) throw Error("Repeated position for "+p.name+".");
  }
  const missing=[...clubs].filter(c=>!seen.has(c));
  if(missing.length) throw Error("Missing clubs: "+missing.join(", ")+".");
  return players.sort((a,b)=>a.number-b.number);
}

export function compareSeasons(players:ListedPlayer[], before=previousList) {
  const result:Record<string,string[]>={"New names":[],"Missing from list":[],"Club changes":[],
    "Position changes":[],"Number changes":[],"Check spelling":[]};
  const index=new Map(before.map(p=>[key(p.name),p]));
  const current=new Set(players.map(p=>key(p.name)));
  const describe=(p:ListedPlayer)=>p.name+" · "+p.club+" · "+p.pos+" · #"+p.number;
  for(const p of players){
    let old=index.get(key(p.name));
    if(!old && key(p.name)==="cooper duff-tytler" && !current.has("cooper d-tytler")){
      old=index.get("cooper d-tytler");
      if(old) result["Check spelling"].push(old.name+" → "+p.name);
    }
    if(!old){result["New names"].push(describe(p));continue;}
    index.delete(key(old.name));
    if(club(p.club)!==club(old.club)) result["Club changes"].push(p.name+" · "+old.club+" → "+p.club);
    if(p.pos!==old.pos) result["Position changes"].push(p.name+" · "+old.pos+" → "+p.pos);
    if(p.number!==old.number) result["Number changes"].push(p.name+" · "+old.number+" → "+p.number);
  }
  result["Missing from list"]=[...index.values()].map(describe);
  return result;
}
