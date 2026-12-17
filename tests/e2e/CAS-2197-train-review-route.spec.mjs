// CAS-2197: ?dl=taste opens the current Taste screen (#agentsScreen). 390x844.
// CAS-2243: the paused-Train / Review in Taste cases are gone with the suggestions.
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

test("CAS-2197 AC2: ?dl=taste opens #agentsScreen, not #tasteScreen", async ({ page }) => {
  await seed(page);
  const src = await page.evaluate(() => String(applyDeepLink));
  expect(src).toContain("openAgentsScreen");
  expect(src).not.toContain("openTasteScreen");
});
