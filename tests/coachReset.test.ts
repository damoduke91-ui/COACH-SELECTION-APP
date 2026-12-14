import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";

const js = ts.transpileModule(readFileSync(new URL("../app/api/admin/coach-reset/route.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

test("only production admins may issue private codes to confirmed coaches", async () => {
  const profiles = [
    { id: "a", role: "admin", environment: "production", coach_id: null },
    { id: "b", role: "coach", environment: "production", coach_id: 1 },
    { id: "c", role: "coach", environment: "preview", coach_id: 2 },
    { id: "d", role: "coach", environment: "production", coach_id: 3 },
    { id: "d", role: "admin", environment: "preview", coach_id: null },
  ];
  let issued = 0;
  const db = {
    auth: {
      getUser: async (id: string) => ({ data: { user: { id } } }),
      admin: {
        getUserById: async (id: string) => ({ data: { user: { email: id + "@example.test", email_confirmed_at: "verified" } } }),
        generateLink: async ({ type, email }: { type: string; email: string }) => {
          issued++;
          assert.equal(type, "recovery");
          assert.equal(email, "b@example.test");
          return { data: { user: { id: "b" }, properties: { email_otp: "012345", action_link: "private" } } };
        },
      },
    },
    from() {
      let data = profiles;
      const q = {
        select() { return q; },
        eq(key: keyof typeof profiles[number], value: unknown) { data = data.filter(row => row[key] === value); return q; },
        not() { data = data.filter(row => row.coach_id !== null); return q; },
        maybeSingle() { return { data: data[0] }; },
        then(resolve: (value: unknown) => void) { resolve({ data }); },
      };
      return q;
    },
  };
  const routes = {} as { POST: (request: Request) => Promise<Response> };
  const env = { VERCEL_ENV: "production" };
  runInNewContext(js, { exports: routes, Response, process: { env }, require: () => ({ APP_ENV: "production", supabaseAdmin: db }) });
  const send = (actor: string, id: string) => routes.POST(new Request("https://example.test", {
    method: "POST", headers: actor ? { authorization: "Bearer " + actor } : {}, body: JSON.stringify({ id }),
  }));
  assert.equal((await send("", "b")).status, 401);
  assert.equal((await send("b", "a")).status, 403);
  assert.equal((await send("a", "a")).status, 400);
  assert.equal((await send("a", "c")).status, 404);
  assert.equal((await send("a", "d")).status, 403);
  env.VERCEL_ENV = "preview";
  assert.equal((await send("a", "b")).status, 403);
  env.VERCEL_ENV = "production";
  assert.equal(issued, 0);
  const result = await send("a", "b");
  assert.equal(result.status, 200);
  assert.match(result.headers.get("cache-control")!, /no-store/);
  assert.deepEqual(await result.json(), { code: "012345" });
  assert.equal(issued, 1);
});
