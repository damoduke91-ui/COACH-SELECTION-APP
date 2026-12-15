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
      db.from("app_settings").select("season_year").eq("environment",env).single(),
      db.from("profiles").select("coach_id,coach_name,team_name").eq("role","coach").eq("environment",accountEnv).order("coach_id")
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
    const existing = await db.from("season_draft_rosters").select("imported_at,source").eq("environment",env).eq("season_year",year).maybeSingle();
    if (req.method==="GET") return Response.json({ year, coaches:accounts.data, existing:existing.data,
      enabled:!existing.error && year===2027 && env==="production" && process.env.VERCEL_ENV==="production" },{headers});
    if (existing.error || existing.data || env!=="production" || process.env.VERCEL_ENV!=="production" || year!==2027)
      return fail("This season is unavailable or has already been imported.",409);
    const body = await req.json();
    if (body.confirm !== "IMPORT 2027" || body.year!==year || !Array.isArray(body.rows) || body.rows.length!==368 ||
      typeof body.source!=="string" || !body.source.trim() || /dummy|simulat|practice|test.room|2026/i.test(body.source))
      return fail("Check the season, source and confirmation. Practice drafts cannot be saved.");
    const {pools,problems} = review(body.rows,accounts.data,body.mapping);
    if (problems.length) return fail(problems[0]);
    const saved = await db.from("season_draft_rosters").insert({environment:env,season_year:year,pools,picks:body.rows,
      mapping:body.mapping,source:body.source,imported_by:user.id});
    if (saved.error) return fail("Import blocked. Check for an existing draft, selections or results before trying again.",409);
    return Response.json({saved:true},{headers});
  } catch { return fail("Unable to process the draft. Reload and check the import status.",503); }
}
export {handle as GET,handle as POST};