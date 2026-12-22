import { isDeepStrictEqual } from "node:util";
import { review, type Coach, type PickRow, type Pools } from "./draftImport.ts";
import { compareList, type ListedPlayer } from "./draftReadiness.ts";
import { fixtureRows, generateFixture } from "./draftFixture.ts";
import { availabilityForRound, getAflAppTeamCode, type TeamListRow } from "./playerAvailability.ts";

type Game = {afl_round:number; afl_match_id:number; home_app_team_code:string; away_app_team_code:string;
  utc_start_time:string|null; status:string};
type Settings = {current_afl_round:number; current_super8_round:number; team_lockout:boolean;
  lockout_enabled:boolean; lockout_at:string|null};
export type Snapshot = {
  env:string; active:boolean; coaches:Coach[]; registrations:(string|null)[];
  list:{players:ListedPlayer[];revision:number}|null;
  draft:{picks:PickRow[]; mapping:Record<number,number>; pools:Pools; source:string}|null;
  fixtures:ReturnType<typeof fixtureRows>; games:Game[]; teams:TeamListRow[]; settings:Settings;
  stats:{afl_team_code:string;player_name:string;af:number|null}[];
};
export type Check = {title:string; state:"Ready"|"Pending"|"Review"; detail:string; href?:string};

export function roundOne(s:Snapshot) {
  const {coaches,registrations,list,draft,fixtures,games,settings}=s;
  const checks:Check[]=[];
  const add=(title:string,state:Check["state"],detail:string,href?:string)=>checks.push({title,state,detail,href});
  const registered=registrations.filter(r=>r===null).length;
  const valid=coaches.length===8 && registered===8 &&
    coaches.every(c=>Number.isInteger(c.coach_id) && c.coach_id>0 && c.team_name?.trim() && c.coach_name?.trim()) &&
    new Set(coaches.map(c=>c.coach_id)).size===8 &&
    new Set(coaches.map(c=>c.team_name.trim().toLowerCase())).size===8;
  add("Coach accounts",valid?"Ready":"Review",registered+" of 8 verified. "+
    (valid?"All teams have distinct accounts.":"Check registrations and team names. "+registrations.filter(Boolean).join(", ")), "/admin/draft-import");
  const players=list?.players??[];
  const listOK=players.length>=368 && new Set(players.map(p=>p.number)).size===players.length;
  add("2027 playing list",listOK?"Ready":list?"Review":"Pending",listOK?
    players.length+" players saved in revision "+list?.revision+".":"Save the official 2027 workbook when available.","/admin/player-list");

  const picks=draft?.picks??[];
  const result=draft && valid ? review(picks,coaches,draft.mapping):null;
  const squads=result && !result.problems.length && isDeepStrictEqual(result.pools,draft?.pools) &&
    !/dummy|simulat|practice|test.room|2026/i.test(draft?.source??"");
  add("Draft squads",squads?"Ready":draft?"Review":"Pending",squads?
    "8 squads of 46 with all required positions covered.":result?.problems[0] ??
    (draft?"Check the saved squads against coach assignments.":"Import the completed draft after draft night."),"/admin/draft-import");
  const unique=new Set(picks.map(p=>p.number)).size;
  const difference=listOK && draft ? compareList(picks,players)[0]:null;
  const duplicate=unique!==picks.length || new Set(picks.map(p=>p.name.trim().toLowerCase())).size!==picks.length;
  add("Player ownership",duplicate || difference?"Review":!draft || !listOK?"Pending":unique===368?"Ready":"Review",
    duplicate?"Duplicate player in the draft. Review the original picks.":difference ||
    (!draft || !listOK?"Requires the saved playing list and draft.":unique+" of 368 distinct players matched to the list."),"/admin/draft-import");

  const draw=draft && valid ? generateFixture(picks,coaches,draft.mapping):null;
  const expected=draw ? fixtureRows(draw,s.env):[];
  // Within a matchup the smaller row ID belongs to the home team.
  const exact=fixtures.length===112 && expected.length===112 && expected.every((row,i)=>
    isDeepStrictEqual(row,fixtures[i]));
  add("Super 8 fixture",exact?"Ready":fixtures.length?"Review":"Pending",exact?
    "56 games match the draft order, venues and AFL rounds.":fixtures.length?
    "Check the published fixture against the saved draft. Found "+fixtures.length+" of 112 team rows.":
    "Review and publish the fixture after importing squads.",exact?"/fixture":"/admin/draft-import");

  const clubs=(g:Game)=>[g.home_app_team_code,g.away_app_team_code].map(getAflAppTeamCode);
  const missing=Array.from({length:24},(_,i)=>i+1).filter(n=>{
    const round=games.filter(g=>g.afl_round===n);
    const count=n===13?8:n>=11 && n<=15?7:9;
    const codes=round.flatMap(clubs);
    return round.length!==count || codes.includes("") || new Set(codes).size!==count*2;
  });
  const schedule=!missing.length && games.length===207 && new Set(games.map(g=>g.afl_match_id)).size===207;
  add("AFL fixture",schedule?"Ready":"Review",schedule?"207 matches across 24 rounds. Later times may be TBC.":
    "Check the AFL schedule and match IDs. "+(missing.length?"Review rounds "+missing.join(", ")+".":""));
  const opening=games.filter(g=>g.afl_round===2);
  const first=!missing.includes(2) && opening.every(g=>g.utc_start_time &&
    new Date(g.utc_start_time).getUTCFullYear()===2027 &&
    ["SCHEDULED","LIVE","POST_GAME","POSTGAME","CONCLUDED","COMPLETED"].includes(g.status))?
    Math.min(...opening.map(g=>Date.parse(g.utc_start_time!))):null;
  const aligned=s.active && settings.current_afl_round===2 && settings.current_super8_round===1;
  add("Active round",aligned?"Ready":s.active && settings.current_afl_round===1?"Pending":"Review",
    "AFL "+settings.current_afl_round+" / Super 8 "+settings.current_super8_round+". "+
    (!s.active?"Check the active season.":aligned?"Rounds aligned.":"Use AFL 2 and Super 8 1 after observation week."),"/dashboard");
  const announced=availabilityForRound(s.teams,2);
  const count=new Set(opening.flatMap(clubs).filter(c=>announced.hasClub(c))).size;
  add("AFL Round 2 team lists",count===18?"Ready":"Pending",count+" of 18 clubs announced. "+
    (count===18?"Check final changes before bounce.":"Recheck after team announcements."));
  const locked=first && aligned && settings.lockout_enabled && Date.parse(settings.lockout_at??"")===first;
  add("First-bounce lockout",!first || settings.team_lockout || (settings.lockout_enabled && !locked)?"Review":locked?"Ready":"Pending",
    !first?"Verify all nine AFL Round 2 start times.":settings.team_lockout?"Manual team lock is on. Check before opening selections.":
    locked?"Automatic deadline matches the first bounce.":settings.lockout_enabled?"Check the selected round and automatic deadline.":
    "Disabled. Select AFL Round 2 before enabling lockout for the opening game.","/dashboard");
  const covered=new Set(s.stats.filter(p=>p.player_name?.trim() && Number.isFinite(p.af))
    .map(p=>getAflAppTeamCode(p.afl_team_code)).filter(Boolean));
  add("Observation week scoring",covered.size?"Review":"Pending",
    covered.size+" clubs with AFL Round 1 fantasy stats. Verify a sample score manually before relying on live results.","/admin/live-stats");
  return {first,checks,env:s.env,checkedAt:new Date().toISOString()};
}
