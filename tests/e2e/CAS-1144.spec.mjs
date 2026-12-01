// CAS-1144: the Watch empty state used to price its "Drop the …" buttons off the last-opened agent's
// Cascade-builder criteria (filt/RELAXERS) — criteria that plays no part in what the Watch tab actually
// lists, so the buttons named controls that didn't empty the tab and didn't fill it when tapped. This spec
// drives the real empty state through the Watch pipeline itself: no agent tracking the active tab (AC1),
// and the tab's own filters hiding everything a real agent would otherwise show (AC2) — asserting in both
// that the legacy per-criterion buttons are gone (AC3).
import { test, expect } from "@playwright/test";
import { toShortlist, finishFlow, toListing, settleListing } from "./helpers.mjs";

const FILM_ID = 900114401;

async function toWatchScreen(page, kind){
  await toShortlist(page, kind);
  await finishFlow(page);
  await toListing(page);
  return page.evaluate(() => cascades[0].id);
}

test.afterEach(async ({ page }) => {
  await page.evaluate(id => {
    const i = MOVIES.findIndex(m => m.tmdb_id === id);
    if(i >= 0) MOVIES.splice(i, 1);
    delete notify[id];
  }, FILM_ID);
});

test("CAS-1144 AC1/AC3: no agent tracking the tab names the real reason and offers Open Agents", async ({ page }) => {
  await toWatchScreen(page, "stream");
  await page.evaluate(() => {
    // CAS-1144: every agent — nothing tracks Streaming. CAS-1613: a v2 agent (CAS-1425) can arrive with no
    // watchMarkers object at all, which windowUsable() already reads as "tracks nothing", so create it empty
    // rather than assuming the v1 shape.
    cascades.forEach(c => { c.watchMarkers = c.watchMarkers || {}; c.watchMarkers.stream = null; });
    render();
  });
  await page.evaluate(() => setWatchTab("stream"));
  await settleListing(page);

  const empty = page.locator("#groups .empty");
  await expect(empty).toBeVisible();
  await expect(empty.locator(".eh")).toHaveText("None of your lists show Streaming.");
  await expect(empty).not.toContainText(/Drop the|Look beyond my services/);

  await empty.locator(".ebtn", { hasText: "Open Agents" }).click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
});

test("CAS-1144 AC2/AC3: a Watch filter hiding everything prices an honest Edit this mood, not legacy relax buttons", async ({ page }) => {
  const cascadeId = await toWatchScreen(page, "stream");
  // Same synthetic-film-past-deriveStatus technique cas753.spec.mjs uses: pinned straight to the agent and
  // armed manually, so it is admitted and placed on Streaming with no dependence on real catalogue taste
  // matching or a specific service pick.
  await page.evaluate(({ cascadeId, id }) => {
    // CAS-1799: as cas753.spec.mjs (CAS-1729/CAS-1765/CAS-1676) — the film needs the account-wide gates cleared
    // (language "xx", confirmed offer, claimedStatus for deriveStatus) and, because the one-agent Watch listing
    // (CAS-1341) is the selected list's own pool, it must be added to that list by hand (mood.in is always admitted).
    MOVIES.push({ tmdb_id: id, title: "CAS-1144 — Streaming Film", status: ["included_streaming"],
      offers: [{ type: "sub", service: "Stan", price: null }], language: "xx", availability_confidence: "confirmed",
      genres: [], age_rating: null, claimedStatus: ["included_streaming"] });
    const e = entryFor(id);
    e.pinnedTo = [cascadeId];
    e.wins = { stream: true };
    e.winsSource = { stream: "manual" };
    if(!watchMoods.some(m => m && m.v2)) watchMoods = oamMoodDefaultsNow();
    const mood = watchMoods.find(m => m && m.v2 && m.id === watchMoodSel) || watchMoods.find(m => m && m.v2);
    if(mood) mood.in = [...(mood.in || []), id];
  }, { cascadeId, id: FILM_ID });
  await page.evaluate(() => { setWatchMineOnly(false); setWatchTab("stream"); render(); });
  await settleListing(page);
  await expect(page.locator(`#card-${FILM_ID}`)).toBeVisible();

  // CAS-1697: a one-agent (v2) list ignores Badges (CAS-1281), so it can't be emptied that way; its listing
  // still honours the tab's search state, so narrow everything out with a title that matches nothing.
  await page.evaluate(() => { watchSearch[watchTab] = "zzz-no-such-title"; render(); });
  await settleListing(page);

  const empty = page.locator("#groups .empty");
  await expect(empty).toBeVisible();
  await expect(empty).not.toContainText(/Drop the|Look beyond my services/);
  const btn = empty.locator(".ebtn");
  await expect(btn).toHaveCount(1);
  await expect(btn).toContainText("Edit this list");
  // CAS-1697: the v2 empty state's button opens the list sheet for editing (no film-count price any more).
  await btn.click();
  await expect(page.locator("#watchSheet")).toHaveClass(/open/);
});
