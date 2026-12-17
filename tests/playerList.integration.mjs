import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const {PGlite}=createRequire(import.meta.url)(process.env.PGLITE_PATH || "@electric-sql/pglite");
const db=new PGlite();
try {
  await db.exec(`
    create role authenticated; create role anon; create role service_role;
    create table profiles(id uuid,environment text,role text);
    create table competition_seasons(environment text,season_year int,status text,primary key(environment,season_year));
    create table app_settings(environment text,season_year int);
    create table season_draft_rosters(environment text,season_year int);
    insert into profiles values('00000000-0000-0000-0000-000000000001','production','admin');
    insert into competition_seasons values('production',2027,'active');
    insert into app_settings values('production',2027);
  `);
  await db.exec(readFileSync(new URL("../supabase/migrations/202612170001_season_player_lists.sql",import.meta.url),"utf8"));
  const save=(revision,id=1)=>db.query(`insert into season_player_lists
    (environment,season_year,revision,source,players,imported_by)
    values ('production',2027,$1,'list.xlsx',$2,$3)`,[revision,JSON.stringify(Array(780).fill({})),
    "00000000-0000-0000-0000-00000000000"+id]);
  await assert.rejects(save(1,2),/blocked/);
  await save(1);
  await assert.rejects(save(1),/blocked/);
  await save(2);
  await assert.rejects(db.exec("insert into season_draft_rosters values ('production',2027,1)"),/latest/);
  await db.exec("insert into season_draft_rosters values ('production',2027,2)");
  await assert.rejects(save(3),/blocked/);
  await db.exec("set role authenticated");
  await assert.rejects(db.exec("select * from season_player_lists"),/permission denied/);
  console.log("Player list revision and draft checks passed");
} finally {await db.close();}
