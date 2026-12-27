// CAS-2176: an open Taste genre is two boxes; sub-genre adjustments are box 2 (CAS-2243: no suggestions, Skip/Apply or tag); ? helper; muted chips; compact alert pills.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function seed(page){
  await guestOnboarded(page);
  await page.evaluate(() => {
    ALL_GENRES.forEach(g => { oneAgentCriteria().styles[g] = { ...(oneAgentCriteria().styles[g] || {}), bar: 0, al: { cinema: false, rent: true, stream: false } }; });
    let n = 0;
    ["Drama", "Comedy"].forEach(g => { const id = -2176000 - (n++); MOVIES.push({ tmdb_id: id, title: `CAS-2176 fixture ${id}`, genres: ["Action", g], status: ["included_streaming"] }); setOpinion(id, "enjoyed"); });
    saveCascades();
    renderAgentsScreen();
  });
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await page.locator('#oaList .oarow[data-style="Action"] .oarowleft').click();
  await expect(page.locator('#oaList .oarow[data-style="Action"]')).toHaveClass(/oa-open/);
}
const row = page => page.locator('#oaList .oarow[data-style="Action"]');

test("CAS-2176: two boxes, no tag/Skip/Apply, helper, muted chips, compact pills", async ({ page }) => {
  await seed(page);
  await expect(row(page).locator(".oagbox")).toHaveCount(1);
  await expect(row(page).locator("#oaAdjustSection")).toHaveCount(1);
  await expect(row(page).locator(".oagbox .oasugtag")).toHaveCount(0);
  const box2 = row(page).locator("#oaAdjustSection");
  await expect(box2.locator(".oasugtag")).toHaveCount(0);
  await expect(box2.locator(".oaprop, .sk, .ap")).toHaveCount(0);
  await expect(page.locator(".oaadjintro")).toHaveCount(0);
  await expect(page.locator(".lg")).toHaveCount(0);
  await box2.locator(".oahelpbtn").click();
  const help = box2.locator(".oahelp");
  await expect(help).toContainText("Cascade works out an adjustment for each pair of genres from the movies you've rated, compared with how you rate movies in general. It updates them automatically as you rate.");
  await expect(help).toContainText("set by you");
  await expect(help).toContainText("Tap any step to set it yourself. Tap Auto to hand it back to Cascade.");
  await expect(help).not.toContainText("suggest");
  await box2.locator(".oahelpbtn").click();
  await expect(box2.locator(".oahelp")).toHaveCount(0);
  const colors = await row(page).locator(".oacchip").evaluateAll(els => els.map(e => getComputedStyle(e).color));
  expect(colors.length).toBeGreaterThan(0);
  colors.forEach(c => expect(c).toBe("rgb(154, 152, 184)"));
  const rowW = await row(page).evaluate(r => r.getBoundingClientRect().width);
  const pills = await row(page).locator(".oaalertsrow .oachip").evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [r.height, r.width]; }));
  expect(pills.length).toBe(3);
  pills.forEach(([h, w]) => { expect(h).toBeLessThanOrEqual(34); expect(w).toBeLessThan(rowW / 3); });
  const rentBorder = await row(page).locator('.oaalertsrow .oachip.on').first().evaluate(e => getComputedStyle(e).borderTopColor);
  expect(rentBorder).not.toBe("rgb(217, 166, 58)");
});

test("CAS-2176 AC2: no tag/Skip/Apply row", async ({ page }) => {
  await seed(page);
  await expect(row(page).locator("#oaAdjustSection")).toHaveCount(1);
  await expect(row(page).locator("#oaAdjustSection .oaprop")).toHaveCount(0);
});

test("CAS-2183: genre name, LISTS, ALERTS and SCORE ADJUSTMENTS share one left edge; no overflow", async ({ page }) => {
  await seed(page);
  const edge = (sel) => row(page).locator(sel).first().evaluate(e => e.getBoundingClientRect().left);
  const lefts = [await edge(".oarowleft"), await edge(".oalistsrow .oasechdr, .oaalertsrow .oasechdr"), await edge(".oaalertsrow .oasechdr"), await edge("#oaAdjustSection .oasechdr")];
  const rowLeft = await row(page).evaluate(r => r.getBoundingClientRect().left);
  const adjBox = await edge("#oaAdjustSection");
  expect(Math.max(...lefts.slice(0, 3)) - Math.min(...lefts.slice(0, 3))).toBeLessThanOrEqual(1);
  expect(Math.abs((lefts[3] - adjBox) - (lefts[0] - rowLeft))).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
