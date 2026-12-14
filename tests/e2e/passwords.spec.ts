import { expect, test, type Page } from "@playwright/test";

test.use({ channel: process.env.PLAYWRIGHT_CHANNEL });
const user = { id: "00000000-0000-0000-0000-000000000077", aud: "authenticated", role: "authenticated", email: "coach@example.test" };
const token = `${Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url")}.${Buffer.from(JSON.stringify({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.test-signature`;
const session = { access_token: token, refresh_token: "test-refresh", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
const authHeaders = { "x-supabase-api-version": "2024-01-01", "access-control-expose-headers": "x-supabase-api-version" };

async function mockAuth(page: Page, signedIn = false) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
  if (signedIn) await page.addInitScript(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), { key, session });
  const calls = { updates: [] as Record<string, string>[], reset: [] as { email: string; redirect: string | null }[], logout: 0,
    failUpdate: false, rateLimit: false, failLogout: false };
  await page.route(`${url}/**`, async route => {
    const request = route.request(); const target = new URL(request.url());
    if (target.pathname.endsWith("/recover")) {
      calls.reset.push({ email: request.postDataJSON().email, redirect: target.searchParams.get("redirect_to") });
      await route.fulfill(calls.rateLimit ? { status: 429, headers: authHeaders, json: { code: "over_email_send_rate_limit", msg: "rate limited" } } : { json: {} }); return;
    }
    if (target.pathname.endsWith("/token")) {
      if (request.postDataJSON().password === "wrong password") {
        await route.fulfill({ status: 400, headers: authHeaders, json: { code: "invalid_credentials", msg: "Invalid login credentials" } });
      } else await route.fulfill({ json: session });
      return;
    }
    if (target.pathname.endsWith("/logout")) {
      calls.logout++;
      await route.fulfill(calls.failLogout ? { status: 500, json: { msg: "temporary failure" } } : { json: {} }); return;
    }
    if (target.pathname.endsWith("/user")) {
      if (request.method() === "PUT") {
        calls.updates.push(request.postDataJSON());
        if (calls.failUpdate) { await route.fulfill({ status: 422, headers: authHeaders, json: { code: "weak_password", msg: "weak password" } }); return; }
      }
      await route.fulfill({ json: user }); return;
    }
    await route.fulfill({ json: target.pathname.endsWith("/app_settings") ? { season_year: 2027 } : [] });
  });
  return calls;
}

test("signed-in coach verifies the current password and preserves new-password spaces", async ({ page }) => {
  const calls = await mockAuth(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/change-password");
  await page.getByLabel("Current password", { exact: true }).fill("wrong password");
  await page.getByLabel("New password", { exact: true }).fill("  New password 42!  ");
  await page.getByLabel("Confirm new password", { exact: true }).fill("different");
  await page.getByRole("button", { name: "Change password", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("do not match");
  expect(calls.updates).toHaveLength(0);
  await page.getByLabel("Confirm new password", { exact: true }).fill("  New password 42!  ");
  await page.getByRole("button", { name: "Change password", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("current password is incorrect");
  expect(calls.updates).toHaveLength(0);
  await page.getByLabel("Current password", { exact: true }).fill("Old password 42!");
  await page.getByLabel("Show passwords").check();
  await expect(page.getByLabel("New password", { exact: true })).toHaveAttribute("type", "text");
  await page.getByLabel("Show passwords").uncheck();
  await page.getByRole("button", { name: "Change password", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("password has been changed");
  expect(calls.updates).toHaveLength(1);
  expect(calls.updates[0]).toMatchObject({ password: "  New password 42!  ", current_password: "Old password 42!" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("change password requires sign-in", async ({ page }) => {
  await mockAuth(page);
  await page.goto("/change-password");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("sign in");
  await expect(page.getByLabel("New password", { exact: true })).toHaveCount(0);
});

test("reset email has the correct redirect, neutral confirmation and resend cooldown", async ({ page, baseURL }) => {
  const calls = await mockAuth(page);
  await page.goto("/forgot-password");
  await page.getByLabel("Email", { exact: true }).fill("coach@example.test");
  await page.getByRole("button", { name: "Send reset email" }).click();
  await expect(page.getByRole("status")).toContainText("If an account exists");
  expect(calls.reset).toEqual([{ email: "coach@example.test", redirect: `${baseURL}/reset-password` }]);
  await expect(page.getByRole("button", { name: /Send again in/ })).toBeDisabled();
});

test("reset links survive reload, save exact passwords and sign out before returning to login", async ({ page }) => {
  const calls = await mockAuth(page);
  await page.goto(`/reset-password#access_token=${token}&refresh_token=test-refresh&type=recovery`);
  await expect(page.getByLabel("New password", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/reset-password$/);
  await page.reload();
  await page.getByLabel("New password", { exact: true }).fill("  Reset password 42!  ");
  await page.getByLabel("Confirm new password", { exact: true }).fill("  Reset password 42!  ");
  calls.failUpdate = true;
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("stronger password");
  calls.failUpdate = false;
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByRole("status")).toContainText("password has been reset");
  expect(calls.updates[1]).toMatchObject({ password: "  Reset password 42!  " });
  expect(calls.logout).toBe(1);
  expect(await page.evaluate(() => sessionStorage.getItem("coach-password-recovery"))).toBeNull();
  await expect(page.getByRole("link", { name: "Sign in with new password" })).toHaveAttribute("href", "/login");
});

test("expired and missing reset links offer a new email, even with an existing normal session", async ({ page }) => {
  await mockAuth(page, true);
  await page.goto("/reset-password");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("invalid or has expired");
  await page.goto("/reset-password#error=access_denied&error_code=otp_expired&error_description=Expired");
  await expect(page.getByRole("link", { name: "Request a new reset email" })).toBeVisible();
  await expect(page.getByLabel("New password", { exact: true })).toHaveCount(0);
});

test("rate limiting gives a retry message and a cooldown", async ({ page }) => {
  const calls = await mockAuth(page); calls.rateLimit = true;
  await page.goto("/forgot-password");
  await page.getByLabel("Email", { exact: true }).fill("coach@example.test");
  await page.getByRole("button", { name: "Send reset email" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("wait a minute");
  await expect(page.getByRole("button", { name: /Send again in/ })).toBeDisabled();
});

test("a failed sign-out retries without changing the password twice", async ({ page }) => {
  const calls = await mockAuth(page); calls.failLogout = true;
  await page.goto(`/reset-password#access_token=${token}&refresh_token=test-refresh&type=recovery`);
  await page.getByLabel("New password", { exact: true }).fill("Reset password 42!");
  await page.getByLabel("Confirm new password", { exact: true }).fill("Reset password 42!");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("password was saved");
  expect(calls.updates).toHaveLength(1);
  calls.failLogout = false;
  await page.getByRole("button", { name: "Finish signing out" }).click();
  await expect(page.getByRole("status")).toContainText("password has been reset");
  expect(calls.updates).toHaveLength(1);
});
