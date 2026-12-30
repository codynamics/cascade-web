// CAS-2411: STREAMING ON — "Services I don't have" is collapsed by default; the All chip + a summary stay visible.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function open(page, extra) {
  await guestOnboarded(page);
  await page.evaluate(async (extra) => {
    await applyShowsFlag(true);
    const mine = SUB_SERVICES[0];
    prefs.sub = new Set([mine]); prefs.on = true;
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", medium: "both", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("t", "Test", { svcMine: true, svcOthers: false, svcPicks: [], ...extra })];
    saveCascades();
    openOamMoodSheetFor("t");
    if (!oamSecOpen.has("svc")) window.oamToggleSec("svc");
  }, extra || {});
  await page.waitForTimeout(400);
}

test("CAS-2411: collapsed by default, chevron expands, reopening collapses again", async ({ page }) => {
  await open(page);
  const sec = page.locator("#oamSvcSec");
  await expect(sec.locator(".oamothershd")).toContainText("SERVICES I DON'T HAVE");
  await expect(sec.getByRole("button", { name: "All services I don't have" })).toBeVisible();
  await expect(sec.locator(".oamotherssum")).toHaveText("None");
  await expect(sec.locator(".oamothersvcs .chip")).toHaveCount(1);
  await sec.locator(".oamothershd").click();
  const n = await page.evaluate(() => oamOtherSvcs().length);
  expect(n).toBeGreaterThan(2);
  await expect(sec.locator(".oamothersvcs .chip")).toHaveCount(n + 1);
  // close and reopen the sheet: collapsed again
  await page.evaluate(() => { openOamMoodSheetFor("t"); if (!oamSecOpen.has("svc")) window.oamToggleSec("svc"); });
  await page.waitForTimeout(300);
  await expect(sec.locator(".oamothersvcs .chip")).toHaveCount(1);
});

test("CAS-2411: summary reads the pick, or All", async ({ page }) => {
  await open(page);
  const hayu = await page.evaluate(() => oamOtherSvcs()[0]);
  await page.evaluate((h) => { oamDraft.svcPicks = new Set([h]); renderOamMoodSheetBody(); }, hayu);
  const label = await page.evaluate((h) => oamSvcChipLabel(h), hayu);
  await expect(page.locator("#oamSvcSec .oamotherssum")).toHaveText(label);
  await page.evaluate(() => { oamDraft.svcPicks = new Set(oamOtherSvcs().slice(0, 4)); renderOamMoodSheetBody(); });
  await expect(page.locator("#oamSvcSec .oamotherssum")).toContainText("+2 more");
  await page.getByRole("button", { name: "All services I don't have" }).click();
  await expect(page.locator("#oamSvcSec .oamotherssum")).toHaveText("All");
});

test("CAS-2411: tapping All while collapsed toggles it and stays collapsed", async ({ page }) => {
  await open(page);
  const all = page.getByRole("button", { name: "All services I don't have" });
  await expect(all).toHaveAttribute("aria-pressed", "false");
  await all.click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => oamDraft.svcOthers)).toBe(true);
  await expect(page.locator("#oamSvcSec .oamothersvcs .chip")).toHaveCount(1);
  await all.click();
  await expect(all).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate(() => oamDraft.svcOthers)).toBe(false);
});
