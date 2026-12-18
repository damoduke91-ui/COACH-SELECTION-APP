import { roundOne, type Snapshot } from "../../../../lib/roundOne";
import { generateFixture, fixtureRows } from "../../../../lib/draftFixture";
import { readSheet, type SavedList } from "../../../../lib/playerListImport";
import { compareList } from "../../../../lib/draftReadiness";
import { supabaseAdmin as db, APP_ENV } from "../../../../lib/supabaseAdmin";
import { review } from "../../../../lib/draftImport";

const headers = { "Cache-Control":"private, no-store" };
function fail(error:string,status=400) { return Response.json({error},{headers,status}); }

async function handle(req:Request) {
  try {
    const token = req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return fail("Please sign in.",401);
    const auth = await db.auth.getUser(token);
    const user = auth.data.user;
    if (!user || auth.error) return fail("Sign in again.",401);
    const env = APP_ENV;
    let admin = await db.from("profiles").select("id").eq("environment",env).eq("id",user.id).eq("role","admin").maybeSingle();
    let accountEnv = env;
    if (env==="preview" && req.method==="GET" && !admin.data && !admin.error) {
      admin = await db.from("profiles").select("id").eq("environment","production").eq("id",user.id).eq("role","admin").maybeSingle();
      accountEnv = "production";
    }
    if (!admin.data || admin.error) return fail("Admin access required.",403);
    const [settings,accounts] = await Promise.all([
      db.from("app_settings").select("season_year,current_afl_round,current_super8_round,lockout_enabled,lockout_at,team_lockout").eq("environment",env).single(),
      db.from("profiles").select("id,coach_id,coach_name,team_name").eq("role","coach").eq("environment",accountEnv).order("coach_id")
    ]);
    const year = settings.data?.season_year;
    if (!year || !accounts.data) return fail("Unable to load the season and coaches.",503);
    const room = new URL(req.url).searchParams.get("room");
    if (req.method==="GET" && room!==null) {
      if (!/^[a-zA-Z0-9_-]{1,60}$/.test(room)) return fail("Enter a valid room ID.");
      try {
        const res = await fetch("https://super8-draft-iczu.vercel.app/api/admin/export-live-draft-xlsx?room_id="+encodeURIComponent(room),
          {cache:"no-store", redirect:"error", signal:AbortSignal.timeout(15000)});
        if (!res.ok || !res.headers.get("content-type")?.includes("spreadsheetml")) throw Error();
        return new Response(res.body,{headers:{...headers,"Content-Type":"application/octet-stream"}});
      } catch { return fail("Draft site unavailable. Upload the Excel export or try again later.",502); }
    }
    const existing = await db.from("season_draft_rosters").select("imported_at,source,picks,mapping,pools").eq("environment",env).eq("season_year",year).maybeSingle();
    const coaches = accounts.data.map(({coach_id,coach_name,team_name})=>({coach_id,coach_name,team_name}));
    const [season, activity, registrations] = await Promise.all([
      db.from("competition_seasons").select("status").eq("environment",env).eq("season_year",year).single(),
      Promise.all(["coach_team_selections","round_submissions","super8_match_results"].map(table=>
        db.from(table).select("season_year").eq("environment",env).eq("season_year",year).limit(1))),
      Promise.all(accounts.data.map(async account=>{
        const {data,error}=await db.auth.admin.getUserById(account.id);
        const user=data.user;
        if(error || !user || !user.email_confirmed_at || Date.parse(user.banned_until ?? "")>Date.now())
          return account.team_name || "Unnamed team";
        return null;
      }))
    ]);
    const blockers:string[]=[];
    if(existing.error || season.error || activity.some(row=>row.error)) blockers.push("Could not verify season data. Refresh to retry.");
    if(!season.error && (year!==2027 || season.data.status!=="active")) blockers.push("2027 must be the active season.");
    if(activity.some(row=>row.data?.length)) blockers.push("Selections, submissions or results already exist.");
    if(coaches.length!==8 || new Set(coaches.map(c=>c.coach_id)).size!==8 ||
      new Set(coaches.map(c=>c.team_name?.trim().toLowerCase())).size!==8 ||
      coaches.some(c=>!c.team_name?.trim() || !c.coach_name?.trim() || !Number.isInteger(c.coach_id) || c.coach_id<1))
      blockers.push("Check that eight distinct coaches and teams are configured.");
    for(const team of registrations) if(team) blockers.push("Unable to verify coach registration for "+team+".");
    const stored = await db.from("season_player_lists").select("players,source,revision,imported_at")
      .eq("environment",env).eq("season_year",year).order("revision",{ascending:false}).limit(1).maybeSingle();
    if(stored.error && !(env==="preview" && stored.error.code==="PGRST205"))
      return fail("Could not verify the saved playing list. Try again before importing.",503);
    const savedList = stored.data as SavedList | null;
    if(req.method==="GET" && new URL(req.url).searchParams.get("action")==="round-one"){
      if(year!==2027) return fail("Round 1 readiness requires the 2027 season.",409);
      if(existing.error || season.error || stored.error) return fail("Unable to verify season records. Refresh to retry.",503);
      const scoped=(table:string,columns:string)=>db.from(table).select(columns)
        .eq("environment",env).eq("season_year",2027);
      const [fixtures,games,teams,stats]=await Promise.all([
        scoped("season_fixture","environment,season_year,competition_round,afl_round,matchup_index,coach_id,coach_name,opponent_coach_id,opponent_coach_name")
          .order("competition_round").order("matchup_index").order("id"),
        scoped("afl_matches","afl_round,afl_match_id,home_app_team_code,away_app_team_code,utc_start_time,status"),
        scoped("weekly_team_lists","round,player_name,afl_team,role1,role2").eq("round",2),
        scoped("afl_player_round_stats","afl_team_code,player_name,af").eq("afl_round",1)
      ]);
      if(!fixtures.data || !games.data || !teams.data || !stats.data || !settings.data)
        return fail("Could not load all Round 1 checks. Refresh to retry.",503);
      return Response.json(roundOne({env,active:season.data?.status==="active",coaches,registrations,
        list:savedList,draft:existing.data,settings:settings.data,
        fixtures:fixtures.data as unknown as Snapshot["fixtures"],games:games.data as unknown as Snapshot["games"],
        teams:teams.data as unknown as Snapshot["teams"],stats:stats.data as unknown as Snapshot["stats"]
      }),{headers});
    }
    const listEnabled = year===2027 && env==="production" && process.env.VERCEL_ENV==="production" &&
      !existing.data && !existing.error && !season.error && season.data.status==="active" &&
      activity.every(row=>!row.error && !row.data?.length);
    if (req.method==="POST" && new URL(req.url).searchParams.get("action")==="players") {
      if(!listEnabled) return fail("Player list changes are closed for this season.",409);
      const input=await req.json();
      if(input.confirm!=="SAVE 2027" || input.year!==year || !Array.isArray(input.grid) ||
        typeof input.source!=="string" || !input.source.trim() || input.source.length>255 ||
        typeof input.sheet!=="string" || input.revision!==(savedList?.revision??0))
        return fail("Refresh the list and check your confirmation.",409);
      let parsed;
      try { parsed=readSheet(input.grid,input.sheet,input.source); }
      catch { return fail("The workbook did not pass player list validation."); }
      if(parsed.year!==year) return fail("Practice files cannot be saved.");
      const {error}=await db.from("season_player_lists").insert({
        environment:env,season_year:year,players:parsed.players,source:input.source,
        revision:input.revision+1,imported_by:user.id
      });
      if(error) return fail("Could not save. Reload to check for a newer list or completed draft.",409);
      return Response.json({saved:true},{headers});
    }
    const draft=existing.data;
    const summary=draft ? {source:draft.source, imported_at:draft.imported_at} : null;
    const publish=req.method==="POST" && new URL(req.url).searchParams.get("action")==="fixture";
    let fixture=null;
    let fixtureCount=0;
    if(year===2027 && draft && (publish || req.method==="GET")){
      const check=await db.from("season_fixture").select("id",{count:"exact",head:true})
        .eq("environment",env).eq("season_year",year);
      if(check.error || check.count===null) blockers.push("Unable to verify the fixture. Refresh to retry.");
      fixtureCount=check.count??0;
      if(!fixtureCount && draft.source && !/dummy|simulat|practice|test.room|2026/i.test(draft.source) &&
         !review(draft.picks,coaches,draft.mapping).problems.length)
        fixture=generateFixture(draft.picks,coaches,draft.mapping);
    }
    if(publish){
      if(!fixture || blockers.length || env!=="production" || process.env.VERCEL_ENV!=="production")
        return fail("Fixture unavailable or already published. Refresh to check.",409);
      const input=await req.json();
      if(input.confirm!=="PUBLISH 2027" || input.revision!==summary?.imported_at ||
         input.preview!==JSON.stringify(fixture))
        return fail("Refresh and review the current draft order before publishing.",409);
      const {error}=await db.from("season_fixture").insert(fixtureRows(fixture,env));
      if(error) return fail("Could not publish. Refresh to check the fixture.",409);
      return Response.json({saved:true},{headers});
    }
    if (req.method==="GET") return Response.json({ year, coaches, existing:summary,fixture,fixtureCount,savedList,listEnabled, blockers,
      registered:registrations.filter(t=>t===null).length,
      enabled:!blockers.length && !existing.error && year===2027 && env==="production" && process.env.VERCEL_ENV==="production" },{headers});
    if (blockers.length || existing.error || existing.data || env!=="production" || process.env.VERCEL_ENV!=="production" || year!==2027)
      return fail("This season is unavailable or has already been imported.",409);
    const body = await req.json();
    if (body.confirm !== "IMPORT 2027" || body.year!==year || !Array.isArray(body.rows) || body.rows.length!==368 ||
      typeof body.source!=="string" || !body.source.trim() || /dummy|simulat|practice|test.room|2026/i.test(body.source))
      return fail("Check the season, source and confirmation. Practice drafts cannot be saved.");
    const {pools,problems} = review(body.rows,accounts.data,body.mapping);
    if (problems.length) return fail(problems[0]);
    if((body.listRevision??null)!==(savedList?.revision??null))
      return fail("The saved playing list changed. Reload and review the draft.",409);
    if(savedList){
      const differences=compareList(body.rows,savedList.players);
      if(differences.length) return fail(differences[0]);
    }
    const saved = await db.from("season_draft_rosters").insert({environment:env,season_year:year,pools,picks:body.rows,
      player_list_revision:savedList?.revision??null,
      mapping:body.mapping,source:body.source,imported_by:user.id});
    if (saved.error) return fail("Import blocked. Check for an existing draft, selections or results before trying again.",409);
    return Response.json({saved:true},{headers});
  } catch { return fail("Unable to process the draft. Reload and check the import status.",503); }
}
export {handle as GET,handle as POST};
