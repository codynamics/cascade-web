// CAS-2148: the knows-you card's "Most useful next" line is replaced by a Train Cascade pointer box (under 40% only).
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function openTaste(page){
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action", "Comedy"], favs: ["Action"] })];
    saveCascades();
    renderAgentsScreen();
  });
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator("#knowsYouCard")).toBeVisible();
}

test("CAS-2148: under 40% the opened card shows a Train Cascade button that opens Train Cascade", async ({ page }) => {
  await openTaste(page);
  const pct = await page.evaluate(() => knowsYou().overall);
  expect(pct).toBeLessThan(40);
  await expect(page.locator("#knowsYouCard")).not.toContainText("Most useful next");
  // CAS-2175: the paragraph box is gone; the opened card carries a Train Cascade button instead.
  await expect(page.locator("#knowsYouTrainBox")).toHaveCount(0);
  await page.locator("#knowsYouCard .kyhdbtn").click();
  await page.locator("#knowsYouCard .kytrainbtn").click();
  expect(await page.evaluate(() => watchMoodSel)).toBe("train");
});

test("CAS-2148: at 40% or more there is no box", async ({ page }) => {
  await openTaste(page);
  const html = await page.evaluate(() => {
    const real = knowsYou;
    knowsYou = () => ({ ...real(), overall: 55, level: "Knows you fairly well" });
    try { return knowsYouCardHTML(); } finally { knowsYou = real; }
  });
  expect(html).not.toContain("knowsYouTrainBox");
  expect(html).not.toContain("Rate movies in");
  expect(html).not.toContain("Most useful next");
});
