import * as corrections from "../lib/statCorrections.ts";
import * as schedule from "../lib/aflScheduleRefresh.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import * as guards from "../lib/liveStatsGuards.ts";
import { requireSeasonYear } from "../lib/season.ts";

const compiled = ts.transpileModule(readFileSync(new URL("../app/api/cron/live-afl-stats/route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function harness(configured?: string, upcoming = false) {
  const writes: unknown[] = [];
  const events: Record<string, unknown>[] = [];
  let fetches = 0;
  const query = (table: string) => {
    if (upcoming && table === "afl_matches") {
      const q = {
        select: () => q, eq: () => q, is: () => q, in: () => q, gte: () => q,
        order: () => q, data: [],
        lte: () => ({data:[{afl_match_id:9218, afl_match_provider_id:"CD_M20270141702",
          home_team_provider_id:"A",away_team_provider_id:"B",afl_round:17,status:"PLACEHOLDER"}]}),
        update: (payload: unknown) => { writes.push({ table, payload }); return q; },
      };
      return q;
    }
    const q = { select: () => q, eq: () => q,
      maybeSingle: async () => ({ data: { current_afl_round: 1, season_year: 2027 }, error: null }),
      single: async () => ({ data: { status: "active" }, error: null }),
      update: (payload: unknown) => { writes.push({ table, payload }); throw Error("Unexpected write"); },
    };
    return q;
  };
  const exports: { GET?: (request: unknown) => Promise<Response> } = {};
  runInNewContext(compiled, { exports, URL, Date: class extends Date { static now() { return Date.parse("2027-04-01T04:00:02Z"); } }, Error,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://mock.local", SUPABASE_SERVICE_ROLE_KEY: "mock", LIVE_STATS_ADMIN_SECRET: "test-secret", AFL_COMP_SEASON_ID: configured } },
    fetch: async (url: URL) => {
      fetches++;
      if (upcoming) {
        assert.equal(url.searchParams.get("pageSize"),"300");
        assert.equal(url.searchParams.has("roundNumber"),false);
        return {ok:true,json:async()=>({matches:[
          {id:9218,providerId:"CD_M20270141702",round:{roundNumber:17},status:"SCHEDULED",
            home:{team:{providerId:"A"}},away:{team:{providerId:"B"}},venue:{name:"MCG"},
            utcStartTime:"2027-07-02T09:30:00Z"},
          {id:9999,providerId:"CD_M20270142501",round:{roundNumber:25},status:"LIVE"},
        ]})};
      }
      return { ok: true, json: async () => ({ matches: [{ id: 1, status: "CONCLUDED", providerId: "CD_M20260140101", compSeason: { providerId: "CD_S2026014" } }] }) }; },
    require(name: string) {
      if (name === "next/server") return { NextResponse: { json: (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init) } };
      if (name === "@supabase/supabase-js") return { createClient: () => ({ from: query }) };
      if (name.endsWith("/statCorrections")) return corrections;
      if (name.endsWith("/aflScheduleRefresh")) return schedule;
      if (name.endsWith("/liveStatsGuards")) return guards;
      if (name.endsWith("/season")) return { requireSeasonYear };
      if (name.endsWith("/liveStatsTelemetry")) return { createLiveStatsTelemetry: () => ({ start: async () => {}, update: async (v: Record<string, unknown>) => { events.push(v); }, finish: async (v: Record<string, unknown>) => { events.push(v); } }) };
      if (name.endsWith("/aflLiveStats")) return {};
      if (name.endsWith("/super8LiveFinalisation")) return { finaliseSuper8RoundFromLiveStats: () => { if(upcoming) return null; throw Error("Finalisation must not run"); } };
      throw Error(`Unexpected module: ${name}`);
    },
  });
  return { writes, events, fetches: () => fetches, get: (headers: Headers) => exports.GET!({ headers, nextUrl: new URL("https://mock.local/api/cron/live-afl-stats") }) };
}

test("invalid configuration and wrong-season response stop cron before fixture/stat writes", async () => {
  for (const configured of ["garbage", "85", "999"]) {
    const h = harness(configured);
    const response = await h.get(new Headers({ "x-admin-secret": "test-secret" }));
    assert.equal(response.status, 500);
    assert.match((await response.json()).error, /season|fixture/i);
    assert.equal(h.writes.length, 0);
    assert.equal(h.fetches(), configured === "999" ? 1 : 0);
    assert.equal(h.events.at(-1)?.status, "failed");
  }
});

test("a spoofed cron user agent cannot reach settings, telemetry or AFL requests", async () => {
  const h = harness();
  assert.equal((await h.get(new Headers({ "user-agent": "vercel-cron" }))).status, 401);
  assert.equal(h.events.length, 0);
  assert.equal(h.fetches(), 0);
});


test("an unconfigured new season is a successful skip without AFL requests or stats writes", async () => {
  for (const configured of [undefined, "", "  "]) {
    const h = harness(configured);
    const response = await h.get(new Headers({ "user-agent": "Upstash-QStash", "x-admin-secret": "test-secret" }));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.action, "skipped");
    assert.match(body.reason, /Live imports paused.*2027/);
    assert.equal(h.fetches(), 0);
    assert.equal(h.writes.length, 0);
    assert.equal(h.events.at(-1)?.status, "skipped");
  }
});

test("hourly cron updates a future fixture without importing future live matches",async()=>{
  const h=harness("102",true);
  const response=await h.get(new Headers({"x-admin-secret":"test-secret"}));
  const body=await response.json();
  assert.equal(response.status,200, JSON.stringify(body));
  assert.deepEqual(h.writes,[{table:"afl_matches",payload:{
    status:"SCHEDULED",venue:"MCG",utc_start_time:"2027-07-02T09:30:00.000Z",
    updated_at:"2027-04-01T04:00:02.000Z",
  }}]);
});

test("a corrected final score uses the existing scorer and submits one atomic change",async()=>{
  const player={id:1,updated_at:"2027-03-25",score_source:"live",afl_team_code:"CAR",player_name:"A",g:2};
  const tables:Record<string,unknown>={
    afl_player_round_stats:[player],
    super8_match_results:[{score_source:"live_fallback"}],
    afl_round_finalisation:{active_source:"live_fallback",live_finalised_at:"2027-03-25"}
  };
  const calls:unknown[]=[];
  const db={
    from:(table:string)=>{
      const q={select:()=>q,eq:()=>q,maybeSingle:()=>q,data:tables[table]};
      return q;
    },
    rpc:(name:string,args:{p_results:{points:number}[];p_round:number})=>{
      assert.equal(name,"correct_final_afl_match");
      assert.equal(args.p_results[0].points,18);
      assert.equal(args.p_round,2);
      calls.push(args);
      return {data:1};
    }
  };
  const fn=runInNewContext(compiled+"\ncorrectMatch",{
    exports:{},require:(name:string)=>name.endsWith("/statCorrections")?corrections:
      name.endsWith("/super8LiveFinalisation")?{calculateRoundResults:({stats}:{stats:typeof player[]})=>[{points:stats[0].g*6}]}:{}
  });
  const game={environment:"preview",afl_round:2,afl_match_id:1};
  const check=(g:number)=>fn(db,game,"2027-03-26",[{...player,g}],["CAR","COL"]);
  assert.equal((await check(2)).count,0);
  assert.equal((await check(3)).count,1);
  tables.super8_match_results=[{score_source:"csv"}];
  assert.equal((await check(4)).count,0);
  assert.equal(calls.length,1);
});
