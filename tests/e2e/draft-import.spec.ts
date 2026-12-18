import {generateFixture} from "../../lib/draftFixture";
import {parsePicks} from "../../lib/draftImport";
import {test,expect} from "@playwright/test";
import * as x from "xlsx";
import {COACH_PLAYER_POOLS} from "../../lib/playersByCoach";

test.use({channel:process.env.PLAYWRIGHT_CHANNEL});
test("preview room and Excel fallback without writing any real squads",async({page})=>{
  const coaches=Object.keys(COACH_PLAYER_POOLS).map((coach_name,i)=>({coach_name,coach_id:i+1,team_name:"Team "+(i+1)}));
  const rows=coaches.flatMap(c=>Object.entries(COACH_PLAYER_POOLS[c.coach_name]).flatMap(([pos,players])=>
    players.map(p=>({"Coach ID":c.coach_id+10,"Coach Name":c.coach_name,"Player No":p.number,"Player Name":p.name,Pos:pos,Club:p.club})))
    .map((p,i)=>({...p,Round:i+1,"Pick In Round":c.coach_id,"Overall Pick":i*8+c.coach_id})));
  const wb=x.utils.book_new();
  x.utils.book_append_sheet(wb,x.utils.json_to_sheet(rows),"Live Draft Result");
  const buffer=x.write(wb,{type:"buffer",bookType:"xlsx"});
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL!;
  await page.addInitScript(key=>localStorage.setItem(key,JSON.stringify({user:{id:"admin"},access_token:"mock",refresh_token:"mock",expires_at:Date.now()/1000+3600})), "sb-"+new URL(url).hostname.split(".")[0]+"-auth-token");
  await page.route(url+"/**",r=>r.fulfill({json:new URL(r.request().url()).pathname.endsWith("app_settings")?{season_year:2027}:null}));
  const fixture=generateFixture(parsePicks(rows),coaches,Object.fromEntries(coaches.map(c=>[c.coach_id+10,c.coach_id])));
  let saves=0;
  await page.route("**/api/admin/draft-import*",async r=>{
    if(r.request().method()==="POST"){saves++;await r.fulfill({json:{saved:true}});return;}
    if(r.request().url().includes("?room=")){await r.fulfill({body:buffer});return;}
    await r.fulfill({json:{coaches,registered:8,blockers:[],year:2027,enabled:true,fixture,fixtureCount:saves===2?112:0,existing:saves?{source:"final.xlsx",imported_at:"revision"}:null}});
  });
  await page.goto("/admin/draft-import");
  await page.getByText("Try a 2026 practice draft").click();
  await expect(page.getByText("2026 practice draft · 368 picks")).toBeVisible();
  await expect(page.getByText(/Preview only/)).toBeVisible();
  await page.getByText("Review draft order and fixture").click();
  await expect(page.locator("tbody tr")).toHaveCount(56);
  await expect(page.getByText("Round 10 / AFL Round 16")).toBeVisible();
  await expect(page.getByText("Publish fixture")).toHaveCount(0);
  await page.getByLabel("Draft room ID").fill("DUMMY1");
  await page.getByText("Preview room").click();
  await expect(page.getByText(/Preview only/)).toBeVisible();
  await expect(page.locator("details")).toHaveCount(8);
  await page.getByLabel("Excel export").setInputFiles({name:"final.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer});
  const save=page.getByText("Import all eight squads");
  await expect(save).toBeDisabled();
  await expect(page.getByText("Checks pending")).toBeVisible();
  await page.getByLabel("Compare AFL playing list").setInputFiles({name:"players.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer});
  await expect(page.getByText("Ready to confirm")).toBeVisible();
  await page.locator("select").first().selectOption("2");
  await expect(page.getByText("Needs attention")).toBeVisible();
  await expect(save).toHaveCount(0);
  await page.locator("select").first().selectOption("1");
  await page.getByLabel("Type IMPORT 2027").fill("IMPORT 2027");
  expect(saves).toBe(0);
  await save.click();
  await expect(page.getByText(/Squads imported/)).toBeVisible();
  expect(saves).toBe(1);
  await page.getByText("Review draft order and fixture").click();
  const publish=page.getByText("Publish fixture",{exact:true});
  await expect(publish).toBeDisabled();
  await page.getByLabel("Type PUBLISH 2027").fill("PUBLISH 2027");
  await publish.click();
  await expect(page.getByText("View published fixture")).toBeVisible();
  expect(saves).toBe(2);
});
