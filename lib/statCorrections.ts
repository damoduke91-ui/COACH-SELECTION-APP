import type { AflPlayerRoundStatUpsertRow as Row } from "./aflLiveStats.ts";

type Match = {afl_round:number; season_year:number; final_imported_at:string|null; last_polled_at:string|null};
const hour=3600000;
const day=24*hour;
const clock=new Intl.DateTimeFormat("en-GB",{timeZone:"Australia/Melbourne",year:"numeric",
  month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});

// Represent Melbourne calendar components on a UTC axis for day arithmetic only.
function local(ms:number){
  const p=Object.fromEntries(clock.formatToParts(ms).map(x=>[x.type,Number(x.value)]));
  return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute);
}
function morning(date:number,days:number){
  const wall=Math.floor(date/day)*day+days*day+9*hour;
  // Re-evaluate the offset at the target morning across DST transitions.
  const guess=wall-10*hour;
  return guess+wall-local(guess);
}

export function dueCorrections<T extends Match>(games:T[],now:number){
  const due:T[]=[];
  for(const g of games){
    if(g.season_year!==2027 || !g.final_imported_at) continue;
    const final=Date.parse(g.final_imported_at);
    const checked=Date.parse(g.last_polled_at??g.final_imported_at);
    const times=[final+hour,morning(local(final),1)];
    const round=games.filter(m=>m.afl_round===g.afl_round && m.season_year===2027);
    const expected=g.afl_round===13?8:g.afl_round>=11 && g.afl_round<=15?7:9;
    if(round.length===expected && round.every(m=>m.final_imported_at)){
      const last=local(Math.max(...round.map(m=>Date.parse(m.final_imported_at!))));
      times.push(morning(last,(9-new Date(last).getUTCDay())%7 || 7));
    }
    if(times.some(t=>checked<t && t<=now)) due.push(g);
  }
  // Bound extra AFL requests. Rotate so a bad feed cannot starve another match.
  if(due.length<=2) return due;
  const i=Math.floor(now/(5*60000))%due.length;
  return [due[i],due[(i+1)%due.length]];
}

export const fields=["k","hb","d","m","g","b","t","ho","ga","i50","cl","cg","r50","ff","fa","af"] as const;
export const identity=(r:Row)=>r.afl_team_code+"|"+r.player_name;
export function compareSnapshot(old:Row[],fresh:Row[]){
  const previous=new Map(old.map(r=>[identity(r),r]));
  const next=new Map(fresh.map(r=>[identity(r),r]));
  if(!old.length || old.length!==fresh.length || previous.size!==old.length || next.size!==fresh.length ||
    old.some(r=>!next.has(identity(r)))) throw Error("Player list changed or incomplete. Review the final match manually.");
  return fresh.filter(r=>fields.some(f=>previous.get(identity(r))![f]!==r[f])).length;
}
