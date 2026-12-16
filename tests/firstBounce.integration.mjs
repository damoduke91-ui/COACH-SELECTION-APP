import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { PGlite } = createRequire(import.meta.url)(process.env.PGLITE_PATH || "@electric-sql/pglite");
const db = new PGlite();
try {
  await db.exec(`
    create schema auth;
    create function auth.role() returns text language sql as $$select 'authenticated'::text$$;
    create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
    create table profiles(id uuid, environment text, role text);
    create table app_settings(environment text primary key, season_year int, current_afl_round int,
      lockout_enabled boolean,lockout_at timestamptz,updated_at timestamptz);
    create table afl_matches(environment text,season_year int,afl_round int,afl_match_id int,
      utc_start_time timestamptz,status text);
    create table coach_team_selections(environment text,season_year int);
    insert into app_settings values ('production',2027,1,false,null,null),('preview',2027,1,false,null,null);
    create function public.mock_now() returns timestamptz language sql as $$select current_setting('test.time')::timestamptz$$;
    set test.time = '2027-03-15T12:00:00Z';
  `);
  const sql = readFileSync(new URL("../supabase/migrations/202612160001_first_bounce_lockout.sql",import.meta.url),"utf8");
  await db.exec(sql.replaceAll("clock_timestamp()", "public.mock_now()"));
  const check = async (expected, env="production") => {
    const result=await db.query("select lockout_at from app_settings where environment=$1",[env]);
    assert.equal(result.rows[0].lockout_at?.toISOString() ?? null,expected);
  };
  const settings = changes=>db.exec("update app_settings set "+changes+" where environment='production'");
  const fill = (round,n,at)=>db.exec(`insert into afl_matches select 'production',2027,${round},i,
    '${at}'::timestamptz + (i-1)*interval '1 hour','SCHEDULED' from generate_series(1,${n}) i`);
  await fill(1,8,"2027-03-17T08:30Z");
  await check(null);
  await settings("lockout_enabled=true");
  await check(null);
  await db.exec("insert into afl_matches values ('production',2027,1,9,'2027-03-18T10:10Z','PLACEHOLDER')");
  await check(null);
  await db.exec("update afl_matches set status='SCHEDULED' where afl_match_id=9");
  await check("2027-03-17T08:30:00.000Z");
  await db.exec("update afl_matches set utc_start_time='2027-03-17T08:00Z' where afl_match_id=1");
  await check("2027-03-17T08:00:00.000Z");
  await check(null,"preview");
  const save="insert into coach_team_selections values ('production',2027)";
  await db.exec(save);
  await db.exec("set test.time = '2027-03-17T08:00Z'");
  await assert.rejects(db.exec(save),/closed at first bounce/);
  await db.exec("update afl_matches set utc_start_time='2027-03-17T09:00Z' where afl_match_id=1");
  await check("2027-03-17T08:00:00.000Z");
  await db.exec("insert into profiles values(auth.uid(),'production','admin')");
  await db.exec(save);
  await db.exec("delete from profiles");
  await fill(11,7,"2027-05-27T09:30Z");
  await settings("current_afl_round=11");
  await check("2027-05-27T09:30:00.000Z");
  await db.exec(save);
  await fill(13,8,"2027-06-10T09:30Z");
  await settings("current_afl_round=13");
  await check("2027-06-10T09:30:00.000Z");
  await settings("lockout_enabled=false");
  await check(null);
  console.log("First-bounce lockout integration checks passed");
} finally { await db.close(); }
