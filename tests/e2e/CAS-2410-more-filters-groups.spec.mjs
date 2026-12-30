// CAS-2410: MORE FILTERS groups the movie-only and show-only filters in tagged boxes; the shared ones sit outside.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function open(page, medium){
  await guestOnboarded(page);
  await page.evaluate(async (medium) => {
    await applyShowsFlag(true);
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("t", "Test", { medium })];
    saveCascades();
    openOamMoodSheetFor("t");
    if (!oamSecOpen.has("more")) window.oamToggleSec("more");
  }, medium);
  await page.waitForTimeout(400);
}

test("CAS-2410: Both list — tagged MOVIES ONLY and SHOWS ONLY groups, shared filters outside", async ({ page }) => {
  await open(page, "both");
  const more = page.locator("#oamMoreSec");
  const mv = more.locator(".moregrp.mv"), tv = more.locator(".moregrp.tvg");
  await expect(mv.locator(".moregrphd")).toContainText("MOVIES ONLY");
  await expect(tv.locator(".moregrphd")).toContainText("SHOWS ONLY");
  await expect(mv.locator(".mftog")).toHaveCount(1);
  await expect(mv).toContainText("AWARDS");
  for (const h of ["STATUS", "LENGTH", "PROGRESS"]) await expect(tv).toContainText(h);
  for (const h of ["WHO'S WATCHING: AGE RATINGS", "HOW FAR BACK", "ALSO SHOW WHAT I RATED"]) {
    await expect(more).toContainText(h);
    await expect(more.locator(".moregrp").filter({ hasText: h })).toHaveCount(0);
  }
  await expect(more.locator(".ratedhd")).toHaveText("Also show movies and shows I rated");
  const txt = await more.innerText();
  expect(txt).not.toContain("(SHOWS ONLY)");
  expect(txt).not.toContain("(MOVIES ONLY)");
});

test("CAS-2410: single-type lists show only their own filters and no group tag", async ({ page }) => {
  await open(page, "movies");
  let more = page.locator("#oamMoreSec");
  await expect(more.locator(".moregrp.tvg")).toHaveCount(0);
  await expect(more.locator(".moregrphd")).toHaveCount(0);
  await expect(more).not.toContainText("PROGRESS");
  await expect(more).toContainText("AWARDS");
  await expect(more.locator(".ratedhd")).toHaveText("Also show movies I rated");
  await open(page, "shows");
  more = page.locator("#oamMoreSec");
  await expect(more.locator(".moregrp.mv")).toHaveCount(0);
  await expect(more.locator(".moregrphd")).toHaveCount(0);
  await expect(more).not.toContainText("AWARDS");
  await expect(more).toContainText("PROGRESS");
  await expect(more.locator(".ratedhd")).toHaveText("Also show shows I rated");
});
