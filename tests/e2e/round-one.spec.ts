import {test,expect} from "@playwright/test";

test.use({channel:process.env.PLAYWRIGHT_CHANNEL});
test("readiness uses GET and removes stale checks after an access failure",async({page})=>{
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL!;
  await page.addInitScript(key=>localStorage.setItem(key,JSON.stringify({user:{id:"admin"},access_token:"mock",refresh_token:"mock",expires_at:Date.now()/1000+3600})), "sb-"+new URL(url).hostname.split(".")[0]+"-auth-token");
  await page.route(url+"/**",r=>r.fulfill({json:null}));
  let calls=0;
  await page.route("**/api/admin/draft-import?action=round-one",async r=>{
    expect(r.request().method()).toBe("GET");
    if(calls++) return r.fulfill({status:403,json:{error:"Admin access required."}});
    await r.fulfill({json:{env:"preview",first:1805964600000,checkedAt:new Date().toISOString(),
      checks:[{title:"Draft squads",state:"Pending",detail:"Awaiting draft",href:"/admin/draft-import"}]}});
  });
  await page.goto("/admin/round-one");
  await expect(page.getByText("0 of 1 checks ready")).toBeVisible();
  await expect(page.getByText(/First bounce .*7:50/)).toBeVisible();
  await page.getByText("Refresh checks").click();
  await expect(page.getByText("Admin access required.")).toBeVisible();
  await expect(page.getByText("Awaiting draft")).toHaveCount(0);
});
