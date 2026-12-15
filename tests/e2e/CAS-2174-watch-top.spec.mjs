// CAS-2174: Watch top — Releases chip, no "MY LISTS" label, knows-you strip as level + coloured bar,
// two-line "Cascade learned something" card.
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
  const strip = page.locator("#knowsYouStrip");
  await expect(strip).toBeVisible();
  const level = await page.evaluate(() => knowsYouLevel(knowsYou().overall));
  const text = await strip.innerText();
  expect(text).toContain(level);
  expect(text).not.toContain("%");
  await expect(strip.locator(".kylvbar")).toHaveCount(1);
  await expect(strip.locator(".kylvdiv")).toHaveCount(3);
});

test("CAS-2174 AC2: learned-something card is two lines, no icon, no See Taste button", async ({ page }) => {
  await guestOnboarded(page);
  await page.evaluate(() => {
    const slot = document.getElementById("rnudgeSlot");
    slot.innerHTML = rnudgeCardHTML("taste", "Adv with Sci is up 7 from your ratings", 0).trim();
  });
  const card = page.locator("#rnudgeSlot .rnudge");
  await expect(card).toBeVisible();
  await expect(card.locator("button.go")).toHaveCount(0);
  await expect(card.locator(".ic")).toHaveCount(0);
  await expect(card.locator(".t")).toHaveText("Cascade learned something");
  expect(await card.locator(".t").evaluate(e => getComputedStyle(e).whiteSpace)).toBe("nowrap");
  expect(await card.locator(".s").evaluate(e => getComputedStyle(e).whiteSpace)).toBe("nowrap");
  const box = await card.boundingBox();
  expect(box.height).toBeLessThanOrEqual(72);
});
