// Run with @electric-sql/pglite installed in the test runtime.
const {PGlite}=require("@electric-sql/pglite");
const assert=require("node:assert/strict");
const fs=require("node:fs");
(async()=>{
 const db=new PGlite();
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create table season_fixture(environment text,season_year int,afl_round int);
 create table app_settings(environment text,season_year int);
 create table competition_seasons(environment text,season_year int,status text);
 create table afl_matches(id int,environment text,season_year int,afl_round int,afl_match_id int,final_imported_at timestamptz,status text,
 last_polled_at timestamptz,last_imported_at timestamptz,updated_at timestamptz,home_app_team_code text,away_app_team_code text,home_team_code text,away_team_code text);
 create table afl_round_finalisation(environment text,season_year int,afl_round int,csv_imported_at timestamptz,active_source text);
 create table afl_player_round_stats(id int,environment text,season_year int,afl_round int,afl_team_code text,player_name text,score_source text,updated_at timestamptz,
 k int,hb int,d int,m int,g int,b int,t int,ho int,ga int,i50 int,cl int,cg int,r50 int,ff int,fa int,af int);
 create table super8_match_results(environment text,season_year int,afl_round int,score_source text,round_number int,matchup_index int,
 coach_1_id int,coach_2_id int,coach_1_score int,coach_2_score int,source_updated_at timestamptz);
 insert into app_settings values('preview',2027);
 insert into competition_seasons values('preview',2027,'active');
 insert into afl_matches values(1,'preview',2027,2,25,'2027-03-25 12:00Z','CONCLUDED',null,null,null,'CAR','COL');
 insert into super8_match_results values('preview',2027,2,'live_fallback',1,1,1,2,80,90);
 insert into afl_player_round_stats select i,'preview',2027,2,case when i<=23 then 'CAR' else 'COL' end,'Player '||i,'live',now(),5 from generate_series(1,46) i;
 `);
 await db.exec(fs.readFileSync("supabase/migrations/202612220001_stat_corrections.sql","utf8"));
 const rows=(await db.query("select id,updated_at::text,afl_team_code,player_name,k from afl_player_round_stats")).rows;
 const call=async(id=2)=> (await db.query("select correct_final_afl_match('preview',2,25,'2027-03-25 12:00Z','2027-03-25 13:00Z',$1,$2,$3) n",
 [JSON.stringify(rows),JSON.stringify(rows.map(r=>({...r,k:6}))),JSON.stringify([{coach_1_id:id,coach_2_id:1,round_number:1,matchup_index:1,coach_1_score:95,coach_2_score:100}])])).rows[0].n;
 await assert.rejects(call(9),/inconsistent results/);
 assert.equal((await db.query("select max(k) k from afl_player_round_stats")).rows[0].k,5);
 await db.exec("update afl_player_round_stats set score_source='csv' where id=1");
 assert.equal(await call(),-1);
 await db.exec("update afl_player_round_stats set score_source='live' where id=1");
 assert.equal(await call(),46);
 assert.equal(await call(),0);
 assert.deepEqual((await db.query("select coach_1_score,coach_2_score from super8_match_results")).rows[0],{coach_1_score:100,coach_2_score:95});
 assert.equal((await db.query("select min(k) k from afl_player_round_stats")).rows[0].k,6);
 await db.close();
 console.log("Correction transaction passed rollback, CSV protection, score orientation and replay checks.");
})().catch(e=>{console.error(e.message,e.where);process.exitCode=1});
