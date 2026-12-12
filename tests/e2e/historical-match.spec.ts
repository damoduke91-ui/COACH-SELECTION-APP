import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const season = JSON.parse(readFileSync("data/history/2025.json", "utf8"));
const snapshots = JSON.parse(readFileSync("data/history/2025-player-stats.json", "utf8"));
const season2024 = JSON.parse(readFileSync("data/history/2024.json", "utf8"));
const snapshots2024 = JSON.parse(readFileSync("data/history/2024-player-stats.json", "utf8"));

test.use({ channel: process.env.PLAYWRIGHT_CHANNEL });

test("browse the imported game on desktop and mobile without changing live data", async ({ page }) => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const project = new URL(supabaseUrl).hostname.split(".")[0];
  await page.addInitScript(({ key }) => {
    localStorage.setItem(key, JSON.stringify({
      access_token: "test-only", refresh_token: "test-only", token_type: "bearer",
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: "00000000-0000-0000-0000-000000000001", aud: "authenticated", role: "authenticated", email: "test@example.test" },
    }));
  }, { key: `sb-${project}-auth-token` });
  // All account/database traffic is mocked; this test performs no live reads or writes.
  await page.route(`${supabaseUrl}/**`, async route => {
    const url = new URL(route.request().url());
    let body: unknown = [];
    if (url.pathname.endsWith("/app_settings")) body = { season_year: 2027 };
    else if (url.pathname.endsWith("/competition_seasons")) body = [
      { season_year: 2027, status: "active", premier_name: null },
      { season_year: 2026, status: "archived", premier_name: "Snow Coast" },
      { season_year: 2025, status: "archived", premier_name: "Damos Magpies" },
      { season_year: 2024, status: "archived", premier_name: "The Cattery" },
    ];
    else if (url.searchParams.get("season_year") === "eq.2025") {
      body = url.pathname.endsWith("/super8_match_results") ? season.regular_results : season.finals_results;
    } else if (url.searchParams.get("season_year") === "eq.2024") {
      body = url.pathname.endsWith("/super8_match_results") ? season2024.regular_results : season2024.finals_results;
    }
    await route.fulfill({ json: body });
  });
  let requests = 0;
  await page.route("**/api/history/match?**", async route => {
    requests++;
    const params = new URL(route.request().url()).searchParams;
    const key = params.has("final") ? `final-${params.get("final")}` : `round-${params.get("round")}-match-${params.get("match")}`;
    const available = params.get("season") === "2024" ? snapshots2024 : snapshots;
    await route.fulfill(requests === 1 ? { status: 503, json: { error: "Please try again." } } : { json: available[key] });
  });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto("/history");
  await page.getByRole("combobox", { name: "History season" }).selectOption("2025");
  await expect(page.getByRole("button", { name: "View player stats" })).toHaveCount(62);
  const firstRound = page.getByRole("heading", { name: "Super 8 Round 1", exact: true }).locator("..");
  await firstRound.getByRole("button", { name: "View player stats" }).first().click();
  await expect(page.getByRole("region", { name: "Historical player statistics", exact: true }).getByRole("alert")).toContainText("Please try again.");
  await page.getByRole("button", { name: "Try again" }).click();
  const table = page.getByRole("table", { name: "Kalamata Pythons scoring players" });
  await expect(table.getByRole("row")).toHaveCount(19);
  await expect(page.getByRole("table", { name: "Damos Magpies scoring players" }).getByRole("row")).toHaveCount(19);
  await expect(page.getByRole("heading", { name: /Damos Magpies\s*1896 points/ })).toBeVisible();
  await page.getByText("Other squad players (28)", { exact: false }).first().click();
  await expect(page.getByRole("table", { name: "Kalamata Pythons other squad players" }).getByRole("row")).toHaveCount(29);
  await page.getByText("Other squad players (28)", { exact: false }).first().click();
  const panel = page.getByRole("region", { name: "Historical player statistics", exact: true });
  await panel.evaluate(element => element.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: "outputs/history-2025/sample-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(table).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await panel.evaluate(element => element.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: "outputs/history-2025/sample-mobile.png" });
  await page.getByRole("button", { name: "Hide player stats" }).click();
  await expect(table).not.toBeVisible();
  await firstRound.getByRole("button", { name: "View player stats" }).first().click();
  expect(requests).toBe(2);
  await page.getByRole("button", { name: "Hide player stats" }).click();
  const round13 = page.getByRole("heading", { name: "Super 8 Round 13", exact: true }).locator("..");
  await round13.getByRole("button", { name: "View player stats" }).nth(1).click();
  await expect(round13.getByRole("table", { name: "Pogers Bombers scoring players" }).getByRole("row")).toHaveCount(18);
  await expect(round13.getByText("17 players counted in the team score")).toBeVisible();
  await round13.getByRole("button", { name: "Hide player stats" }).click();
  const grandFinal = page.getByRole("heading", { name: "Grand Final", exact: true }).locator("..");
  await grandFinal.getByRole("button", { name: "View player stats" }).click();
  await expect(grandFinal.getByRole("table", { name: "Damos Magpies scoring players" }).getByRole("row")).toHaveCount(19);
  await expect(grandFinal.getByRole("heading", { name: /Damos Magpies\s*1929 points/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await grandFinal.getByRole("region", { name: "Historical player statistics", exact: true }).evaluate(element => element.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: "outputs/history-2025/grand-final-mobile.png" });
  await page.getByRole("combobox", { name: "History season" }).selectOption("2024");
  await expect(page.getByRole("button", { name: "View player stats" })).toHaveCount(62);
  await grandFinal.getByRole("button", { name: "View player stats" }).click();
  await expect(grandFinal.getByRole("heading", { name: /The Cattery\s*1961 points/ })).toBeVisible();
  await expect(grandFinal.getByRole("table", { name: "The Cattery scoring players" }).getByRole("row")).toHaveCount(19);
  await grandFinal.getByRole("button", { name: "Hide player stats" }).click();
  const round4 = page.getByRole("heading", { name: "Super 8 Round 4", exact: true }).locator("..");
  await round4.getByRole("button", { name: "View player stats" }).nth(1).click();
  await expect(round4.getByRole("table", { name: "The Cattery scoring players" }).getByRole("row")).toHaveCount(18);
  await expect(round4.getByText("17 players counted in the team score")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await round4.getByRole("region", { name: "Historical player statistics", exact: true }).evaluate(element => element.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: "outputs/history-2024/round-4-mobile.png" });
  await page.getByRole("combobox", { name: "History season" }).selectOption("2026");
  await expect(page.getByRole("button", { name: "View player stats" })).toHaveCount(0);
});
