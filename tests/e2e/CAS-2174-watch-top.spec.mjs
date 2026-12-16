// CAS-2174: Watch top — Releases chip, no "MY LISTS" label, the Cascade line (CAS-2196) shows the level and Train Cascade ›;
// no learned-something card on Watch.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-2174 AC1: Watch top chips and knows-you strip", async ({ page }) => {
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action"], favs: [] })];
    saveCascades();
    watchMoodSel = "me";
    render();
  });
  await expect(page.locator(".mylistslbl")).toHaveCount(0);
  await expect(page.locator(".moodchip.feed")).toHaveText("Releases");
  await expect(page.locator(".mooddivider").first()).toBeAttached();
  const line = page.locator("#cascadeLine");
  await expect(line).toBeVisible();
  const level = await page.evaluate(() => knowsYouLevel(knowsYou().overall));
  const text = await line.innerText();
  expect(text).toContain(level);
  expect(text).toContain("Train Cascade ›");
  expect(text).not.toContain("%");
  await expect(page.locator("#knowsYouStrip")).toHaveCount(0);
});

test("CAS-2174 AC2: Watch never draws the learned-something or reminder card (CAS-2196)", async ({ page }) => {
  await guestOnboarded(page);
  await page.evaluate(() => { rnudgeSync(); });
  await expect(page.locator('.rnudge[data-k="taste"], .rnudge[data-k="reminder"]')).toHaveCount(0);
});
