import {test,expect} from "@playwright/test";
import * as x from "xlsx";
import {previousList} from "../../lib/playerListImport";

test.use({channel:process.env.PLAYWRIGHT_CHANNEL});
test("practice is read-only, confirmation saves a new list and draft uses it",async({page})=>{
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL!;
  await page.addInitScript(key=>localStorage.setItem(key,JSON.stringify({user:{id:"admin"},access_token:"mock",
    refresh_token:"mock",expires_at:Date.now()/1000+3600})), "sb-"+new URL(url).hostname.split(".")[0]+"-auth-token");
  await page.route(url+"/**",r=>r.fulfill({json:new URL(r.request().url()).pathname.endsWith("app_settings")?{season_year:2027}:null}));
  let saves=0;
  await page.route("**/api/admin/draft-import*",async r=>{
    if(r.request().method()==="POST"){
      expect(r.request().postDataJSON().confirm).toBe("SAVE 2027");
      saves++;await r.fulfill({json:{saved:true}});return;
    }
    await r.fulfill({json:{coaches:[],registered:8,blockers:[],year:2027,enabled:true,listEnabled:true,
      savedList:saves?{players:previousList,source:"sample.xlsx",revision:1,imported_at:"2027-01-10"}:null}});
  });
  const sample=(year:number)=>{
    const book=x.utils.book_new();
    x.utils.book_append_sheet(book,x.utils.json_to_sheet(previousList),year+" Player List");
    return {name:"sample.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer:x.write(book,{type:"buffer",bookType:"xlsx"})};
  };
  await page.goto("/admin/player-list");
  const file=page.getByLabel("Preview workbook");
  await file.setInputFiles(process.env.TEST_PLAYER_LIST||sample(2026));
  await expect(page.getByText(/2026 preview .*780 players/)).toBeVisible();
  const save=page.getByRole("button",{name:"Save 2027 playing list"});
  await expect(save).toHaveCount(0);
  await file.setInputFiles(sample(2027));
  await expect(save).toBeDisabled();
  await page.getByLabel("Search players").fill("Borlase");
  await expect(page.getByText("James Borlase")).toBeVisible();
  expect(saves).toBe(0);
  await page.getByLabel("Type SAVE 2027").fill("SAVE 2027");
  await save.click();
  await expect(page.getByText("2027 · 780 players saved")).toBeVisible();
  expect(saves).toBe(1);
  await page.getByText("Draft import →").click();
  await expect(page.getByText(/Checking against sample.xlsx/)).toBeVisible();
});
