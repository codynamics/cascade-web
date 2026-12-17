// CAS-2143: Taste keeps your place. Opening a genre (while another is open) and a sub-genre step tap
// must not move what the member tapped: the anchor's viewport top stays within 2px, and the sub-genre order holds.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function seedAndOpenTaste(page){
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    ALL_GENRES.forEach(g => { oneAgentCriteria().styles[g] = { ...(oneAgentCriteria().styles[g] || {}), bar: 0, al: { cinema: false, rent: false, stream: false } }; });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action", "Science Fiction", "Comedy"], favs: ["Action", "Science Fiction"] }),
      mk("partner", "Partner", { styles: ["Romance"] })];
    let n = 0;
    [["Comedy", 2], ["Romance", 1]].forEach(([g, k]) => {
      for(let i = 0; i < k; i++){
        const id = -2143000 - (n++);
        MOVIES.push({ tmdb_id: id, title: `CAS-2143 fixture ${id}`, genres: [g], status: ["included_streaming"] });
        setOpinion(id, "enjoyed");
      }
    });
    // CAS-2243: no suggestions any more; rated sub-genres make an open genre tall (rated rows are listed without "Show the others").
    ["Action", "Science Fiction"].forEach(g => ["Drama", "Comedy", "Thriller", "Crime", "Adventure"].forEach(o => {
      const id = -2143000 - (n++);
      MOVIES.push({ tmdb_id: id, title: `CAS-2143 fixture ${id}`, genres: [g, o], status: ["included_streaming"] });
      setOpinion(id, "enjoyed");
    }));
    saveCascades();
    invalidateComputeCaches();
    renderAgentsScreen();
  });
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator("#oaList .oarow").first()).toBeVisible();
}
const row = (page, style) => page.locator(`#oaList .oarow[data-style="${style}"]`);
const rowTop = (page, style) => row(page, style).evaluate(r => r.getBoundingClientRect().top);
const subKeys = (page, style) => row(page, style).locator(".oacrow").evaluateAll(rs => rs.map(r => r.dataset.key));
const firstSubTop = (page, style) => row(page, style).locator(".oacrow").first().evaluate(r => r.getBoundingClientRect().top);

test("CAS-2143 AC1: tapping genre B while A is open keeps B's header where it was tapped", async ({ page }) => {
  await seedAndOpenTaste(page);
  await row(page, "Action").locator(".oarowleft").click();
  await expect(row(page, "Action")).toHaveClass(/oa-open/);
  // Scroll so Science Fiction's header is mid-screen.
  await page.evaluate(() => {
    const sc = document.getElementById("agentsScreen");
    const r = document.querySelector('#oaList .oarow[data-style="Science Fiction"]');
    sc.scrollTop += r.getBoundingClientRect().top - 300;
  });
  const before = await rowTop(page, "Science Fiction");
  await row(page, "Science Fiction").locator(".oarowleft").click();
  await expect(row(page, "Science Fiction")).toHaveClass(/oa-open/);
  await expect(row(page, "Action")).not.toHaveClass(/oa-open/);
  const after = await rowTop(page, "Science Fiction");
  expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
});

async function openScienceFiction(page){
  await row(page, "Science Fiction").locator(".oarowleft").click();
  await expect(row(page, "Science Fiction")).toHaveClass(/oa-open/);
  await expect(row(page, "Science Fiction").locator(".oacrow").first()).toBeVisible();
}

// CAS-2243: the Apply/Skip cases are gone with the suggestions (learned values apply automatically).
test("CAS-2143 AC3: a sub-genre step tap keeps the first sub-genre row and the order", async ({ page }) => {
  await seedAndOpenTaste(page);
  await openScienceFiction(page);
  const ord = await subKeys(page, "Science Fiction");
  expect(ord.length).toBeGreaterThan(2);
  const step =row(page, "Science Fiction").locator(".oacrow").nth(2).locator('.oacstep[data-step="10"]');
  await step.scrollIntoViewIfNeeded();
  const before = await firstSubTop(page, "Science Fiction");
  await step.click();
  const after = await firstSubTop(page, "Science Fiction");
  expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
  expect(await subKeys(page, "Science Fiction")).toEqual(ord);
});
