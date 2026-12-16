// CAS-2146: Train Cascade chip last (after + List and a divider), teal/amber chip family, Train banner, no list subtitles.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function seed(page) {
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action", "Drama", "Comedy"], favs: [] })];
    saveCascades();
    watchMoodSel = "me";
    render();
  });
}

test("CAS-2146 AC1-2: Train chip is last, after divider and + List; teal/amber borders", async ({ page }) => {
  await seed(page);
  const r = await page.evaluate(() => {
    const kids = [...document.querySelector(".moodrow").children];
    const last = kids[kids.length - 1], div = kids[kids.length - 2], add = kids[kids.length - 3];
    return {
      lastTrain: last.classList.contains("train"), div: div.classList.contains("mooddivider"), add: add.id === "moodAddBtn",
      train: getComputedStyle(last).borderTopColor, feed: getComputedStyle(document.querySelector(".moodchip.feed")).borderTopColor,
    };
  });
  expect(r.lastTrain).toBe(true); expect(r.div).toBe(true); expect(r.add).toBe(true);
  expect(r.train).toBe("rgba(94, 208, 190, 0.45)");
  expect(r.feed).toBe("rgba(232, 180, 90, 0.45)");
});

test("CAS-2146 AC3: Train banner below the chip row (stage selector hidden on Train since CAS-2194), no dismiss, no .listrole", async ({ page }) => {
  await seed(page);
  await page.evaluate(() => setWatchMood("train"));
  const b = page.locator("#trainBanner");
  await expect(b).toBeVisible();
  await expect(b.locator("button")).toHaveCount(0);
  await expect(page.locator(".stgroups")).toHaveCount(0);
  const below = await page.evaluate(() => document.querySelector("#trainBanner").getBoundingClientRect().top >= document.querySelector(".moodrow").getBoundingClientRect().bottom);
  expect(below).toBe(true);
  await expect(page.locator(".listrole")).toHaveCount(0);
});
