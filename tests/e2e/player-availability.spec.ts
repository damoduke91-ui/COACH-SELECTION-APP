import { test, expect } from "@playwright/test";

test.use({channel:process.env.PLAYWRIGHT_CHANNEL});
test("Round 1 only marks omissions after that club has announced", async ({page}) => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const settings = {season_year:2027,current_afl_round:1,current_super8_round:1,
    latest_team_list_round:26, team_lockout:false,lockout_enabled:false};
  let announced = false;
  const queries: string[] = [];
  await page.addInitScript(key=>localStorage.setItem(key,JSON.stringify({
    user:{id:"coach"},access_token:"mock",refresh_token:"mock",expires_at:Date.now()/1000+3600
  })), "sb-"+new URL(url).hostname.split(".")[0]+"-auth-token");
  await page.route(url+"/**", async route=>{
    const request = new URL(route.request().url());
    const table = request.pathname.split("/").pop();
    if(table === "app_settings") return route.fulfill({json:settings});
    if(table === "profiles") return route.fulfill({json:{id:"coach",role:"coach",coach_id:1,coach_name:"Adrian Coach 1"}});
    if(table === "afl_matches" && settings.current_afl_round===11){
      return route.fulfill({json:["SYD GEE","CAR COL","ESS FRE","GWS HAW","MEL NM","PTA STK","WBU WCE"]
        .map(pair=>({season_year:2027,afl_round:11,home_app_team_code:pair.split(" ")[0],
          away_app_team_code:pair.split(" ")[1],status:"SCHEDULED",utc_start_time:"2027-05-27T09:30Z"}))});
    }
    if(table === "weekly_team_lists"){
      queries.push(request.searchParams.get("season_year")+"/"+request.searchParams.get("round"));
      return route.fulfill({json:announced ? Array.from({length:26},(_,i)=>({
        round:1,player_name:i===0?"Jack Henry":"Test "+i,afl_team:"Geelong",role1:"",role2:""
      })) : []});
    }
    return route.fulfill({json:table === "season_draft_rosters" ? null : []});
  });
  await page.goto("/select-team");
  await expect(page.getByText(/Waiting for 2027 AFL Round 1/)).toBeVisible();
  await expect(page.locator('[title="Not Playing"]')).toHaveCount(1); // Legend only.
  await expect(page.locator('[title="Team list not yet available"]').nth(1)).toBeVisible();
  announced = true;
  await page.reload();
  await expect(page.getByText(/1 club announced/)).toBeVisible();
  await expect(page.locator('[title="Playing"]').nth(1)).toBeVisible();
  await expect(page.locator('[title="Not Playing"]').nth(1)).toBeVisible();
  await expect(page.locator('[title="Team list not yet available"]').nth(1)).toBeVisible();
  expect([...new Set(queries)]).toEqual(["eq.2027/eq.1"]);
  settings.current_afl_round=11;
  announced=false;
  await page.reload();
  const bye=page.getByText("44. Samuel Collins",{exact:true}).locator("../..");
  await expect(bye.getByText("BYE",{exact:true})).toBeVisible();
  await expect(bye.locator("span[title]")).toHaveCount(0);
});
