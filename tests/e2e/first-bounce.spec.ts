import { test, expect } from "@playwright/test";

test.use({channel:process.env.PLAYWRIGHT_CHANNEL});
test("admin can enable and disable 2027 first bounce without changing manual lockout", async ({page}) => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const start = "2027-03-17T08:30:00Z";
  const settings = { season_year:2027, current_afl_round:1, current_super8_round:1,
    team_lockout:false, lockout_enabled:false, lockout_at:null as string|null };
  const changes: boolean[] = [];
  await page.addInitScript(key=>localStorage.setItem(key,JSON.stringify({
    user:{id:"admin"},access_token:"mock",refresh_token:"mock",expires_at:Date.now()/1000+3600
  })), "sb-"+new URL(url).hostname.split(".")[0]+"-auth-token");
  await page.route(url+"/**", async route=>{
    const request = route.request();
    const table = new URL(request.url()).pathname.split("/").pop();
    if(table === "app_settings"){
      if(request.method() === "PATCH"){
        const body = request.postDataJSON();
        expect(body.team_lockout).toBeUndefined();
        changes.push(body.lockout_enabled);
        settings.lockout_enabled = body.lockout_enabled;
        settings.lockout_at = body.lockout_enabled ? start : null;
      }
      return route.fulfill({json:settings});
    }
    if(table === "profiles") return route.fulfill({json:{id:"admin",role:"admin",coach_name:"Admin"}});
    if(table === "afl_matches") return route.fulfill({json:Array.from({length:9},(_,i)=>({
      season_year:2027,afl_round:1,home_app_team_code:"H"+i,away_app_team_code:"A"+i,
      status:"SCHEDULED",utc_start_time:new Date(Date.parse(start)+i*3600000).toISOString()
    }))});
    return route.fulfill({json:table === "season_draft_rosters" ? null : []});
  });
  page.on("dialog",dialog=>dialog.accept());
  await page.goto("/select-team");
  await expect(page.getByText(/AFL Round 1 .*17 Mar.*7:30/i)).toBeVisible();
  const enable = page.getByRole("button",{name:"Enable first-bounce lockout"});
  await enable.click();
  await expect(page.getByText(/First bounce .*17 Mar.*7:30/i).first()).toBeVisible();
  await page.getByRole("button",{name:"Disable first-bounce lockout"}).click();
  await expect(enable).toBeVisible();
  expect(changes).toEqual([true,false]);
});
