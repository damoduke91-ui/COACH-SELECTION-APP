import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { hasHistoricalPlayerStats, hasHistoricalFinalStats } from "../lib/historicalMatch.ts";
import { buildFinalsBracket } from "../lib/finals.ts";

const snapshot = JSON.parse(readFileSync(new URL("../data/history/2025-round-1-match-1.json", import.meta.url), "utf8"));
const snapshots = JSON.parse(readFileSync(new URL("../data/history/2025-player-stats.json", import.meta.url), "utf8"));
const seasonData = JSON.parse(readFileSync(new URL("../data/history/2025.json", import.meta.url), "utf8"));
const compiled = ts.transpileModule(readFileSync(new URL("../app/api/history/match/route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function harness({ invalid = false, missing = false, mismatch = false, environment = "production" } = {}) {
  const filters: Record<string, unknown> = {};
  let reads = 0;
  function makeQuery(table: string) {
    const query = {
      select() { return query; },
      eq(key: string, value: unknown) { filters[key] = value; return query; },
      async maybeSingle() { return { error: null, data: missing ? null : {
        coach_1_name: "Kalamata Pythons", coach_1_score: mismatch ? 0 : 1568,
        coach_2_name: "Damos Magpies", coach_2_score: 1896,
      } }; },
      then(resolve: (result: { data: unknown[]; error: null }) => unknown) {
        const data = missing ? [] : table === "super8_match_results" ? seasonData.regular_results
          : seasonData.finals_results.map((row: Record<string, unknown>) => mismatch && row.match_code === "GF" ? { ...row, coach_1_score: 1 } : row);
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };
    return query;
  }
  const exported: { GET?: (request: unknown) => Promise<Response> } = {};
  runInNewContext(compiled, {
    exports: exported, process: { env: { NEXT_PUBLIC_SUPABASE_URL: "http://mock", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" } },
    require(name: string) {
      if (name === "next/server") return { NextResponse: { json: (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init) } };
      if (name === "@supabase/supabase-js") return { createClient: () => ({
        auth: { getUser: async () => ({ error: null, data: { user: invalid ? null : { id: "coach" } } }) },
        from(table: string) { assert(["super8_match_results", "finals_results"].includes(table)); reads++; return makeQuery(table); },
      }) };
      if (name.endsWith(".json")) return { default: snapshots };
      if (name.endsWith("/historicalMatch")) return { hasHistoricalPlayerStats, hasHistoricalFinalStats };
      if (name.endsWith("/finals")) return { buildFinalsBracket };
      if (name.endsWith("/supabaseAdmin")) return { APP_ENV: environment };
      throw new Error(`Unexpected dependency ${name}`);
    },
  });
  return { filters, reads: () => reads,
    get: (token = "valid", season = 2025, finalCode = "") => exported.GET!({
      headers: new Headers(token ? { authorization: `Bearer ${token}` } : {}),
      nextUrl: new URL(`http://localhost/api/history/match?season=${season}&${finalCode ? `final=${finalCode}` : "round=1&match=1"}`),
    }),
  };
}

test("historical stats reject anonymous and expired sessions without reading results", async () => {
  for (const [api, token] of [[harness(), ""], [harness({ invalid: true }), "expired"]] as const) {
    assert.equal((await api.get(token)).status, 401);
    assert.equal(api.reads(), 0);
  }
});

test("Grand Final stats require the recorded finals bracket and scores in the same season", async () => {
  const api = harness();
  const response = await api.get("valid", 2025, "GF");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), snapshots["final-GF"]);
  assert.deepEqual(api.filters, { environment: "production", season_year: 2025 });
  assert.equal((await harness({ missing: true }).get("valid", 2025, "GF")).status, 404);
  assert.equal((await harness({ mismatch: true }).get("valid", 2025, "GF")).status, 409);
});

test("historical stats require the exact environment and saved match result", async () => {
  const api = harness();
  const response = await api.get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), snapshot);
  assert.deepEqual(api.filters, { environment: "production", season_year: 2025, round_number: 1, matchup_index: 1 });
  const preview = harness({ environment: "preview", missing: true });
  assert.equal((await preview.get()).status, 404);
  assert.equal(preview.filters.environment, "preview");
  assert.equal((await harness({ mismatch: true }).get()).status, 409);
  assert.equal((await api.get("valid", 2026)).status, 404);
});
