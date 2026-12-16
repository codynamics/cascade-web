// CAS-2196: Watch shows one Cascade line (suggestions -> Taste, or Train Cascade) instead of the knows-you strip and
// the learned-something / reminder cards. ✕ hides it on every list until its sig changes (view.cascadeLineHidden).
// Guest-mode like the neighbouring specs: the account write is captured by stubbing pushViewField, and "a reload"
// re-adopts what was pushed, the way the saved view would be read back on the next load.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });


async function setup(page, recKeys) {
  await guestOnboarded(page);
  await page.evaluate(recKeys => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action"], favs: [] }), mk("partner", "Partner", { styles: ["Action"], favs: [] })];
    saveCascades();
    window.__recKeys = recKeys;
    window.tasteRecs = () => window.__recKeys.length ? [{ style: "Action", keys: window.__recKeys.map(x => ({ key: "Action|" + x, other: x, from: 0, to: -5 })) }] : [];
    window.__pushed = {};
    window.CascadePersistence.pushViewField = (k, v) => { window.__pushed[k] = v; };
    watchMoodSel = "me";
    render();
  }, recKeys);
}
const pick = (page, id) => page.evaluate(id => { watchMoodSel = id; applyMoodToState(currentMood()); render(); }, id);

test("CAS-2196 AC1a: suggestions show N suggestions + ‹ Review in Taste on Me, Partner and Releases; the action opens Taste", async ({ page }) => {
  await setup(page, ["Drama", "Comedy", "Horror"]);
  for (const id of ["me", "partner", "releases"]) {
    await pick(page, id);
    const line = page.locator("#cascadeLine");
    await expect(line).toBeVisible();
    await expect(line).toHaveAttribute("data-state", "suggest");
    await expect(line.locator(".clt")).toHaveText("Suggestions in 1 genre");
    await expect(line.locator(".cla")).toHaveText("‹ Review in Taste");
  }
  await page.locator("#cascadeLine .cla").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
});

test("CAS-2196 AC1b: no suggestions -> level name + Train Cascade ›; tapping selects Train, where no teal line shows", async ({ page }) => {
  await setup(page, []);
  const line = page.locator("#cascadeLine");
  await expect(line).toHaveAttribute("data-state", "train");
  const level = await page.evaluate(() => knowsYou().level);
  await expect(line.locator(".clt")).toHaveText(level);
  await expect(line.locator(".cla")).toHaveText("Train Cascade ›");
  await line.locator(".cla").click();
  expect(await page.evaluate(() => watchMoodSel)).toBe("train");
  await expect(page.locator("#cascadeLine")).toHaveCount(0);
});

test("CAS-2196 AC1c: ✕ on Me hides the line on every list, persists, and a new suggestion brings it back", async ({ page }) => {
  await setup(page, ["Drama"]);
  await page.locator("#cascadeLine .clx").click();
  await expect(page.locator("#cascadeLine")).toHaveCount(0);
  const pushed = await page.evaluate(() => window.__pushed.cascadeLineHidden);
  expect(pushed).toBe("s:Action|Drama");
  for (const id of ["partner", "releases"]) { await pick(page, id); await expect(page.locator("#cascadeLine")).toHaveCount(0); }
  // A reload re-adopts the stored value.
  await page.evaluate(v => { cascadeLineHidden = ""; cascadeLineHidden = v; render(); }, pushed);
  await expect(page.locator("#cascadeLine")).toHaveCount(0);
  // New information: a second suggestion changes the sig.
  await page.evaluate(() => { window.__recKeys = ["Drama", "Comedy"]; render(); });
  await expect(page.locator("#cascadeLine .clt")).toHaveText("Suggestions in 1 genre");
});

test("CAS-2196 AC1d: no knows-you strip and no taste/reminder card on Watch", async ({ page }) => {
  await setup(page, ["Drama"]);
  await expect(page.locator("#knowsYouStrip")).toHaveCount(0);
  await page.evaluate(() => rnudgeSync());
  await expect(page.locator('.rnudge[data-k="taste"], .rnudge[data-k="reminder"]')).toHaveCount(0);
});
