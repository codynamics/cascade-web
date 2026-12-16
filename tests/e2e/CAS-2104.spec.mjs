// CAS-2104: Taste redesign — genre cards, Favourites-first order, only genres in your own lists, bell badge only
// when alerts are on, one header style open or closed, activity-ordered sub-genres.
// Seeds the account in-page: lists Me{Action♥, Sci-fi♥}, Partner{Comedy, Romance}, ratings incl. one Horror film.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function seedAndOpenTaste(page){
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    // Cinema releases has every genre on: it must not add any genre to Taste.
    ALL_GENRES.forEach(g => { oneAgentCriteria().styles[g] = { ...(oneAgentCriteria().styles[g] || {}), bar: 0, al: { cinema: false, rent: false, stream: false } }; });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action", "Science Fiction"], favs: ["Action", "Science Fiction"] }),
      mk("partner", "Partner", { styles: ["Comedy", "Romance"] })];
    // Ratings: Comedy x2, Romance x1, Horror x1 (rated, in no own list); Action alerts on.
    let n = 0;
    [["Comedy", 2], ["Romance", 1], ["Horror", 1]].forEach(([g, k]) => {
      for(let i = 0; i < k; i++){
        const id = -2104000 - (n++);
        MOVIES.push({ tmdb_id: id, title: `CAS-2104 fixture ${id}`, genres: [g], status: ["included_streaming"] });
        setOpinion(id, "enjoyed");
      }
    });
    oneAgentCriteria().styles.Action.al.cinema = true;
    saveCascades();
  });
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator("#oaList .oarow").first()).toBeVisible();
}
const mainRows = page => page.locator("#oaList .oarow");
const styles = page => mainRows(page).evaluateAll(rs => rs.map(r => r.dataset.style));

test("CAS-2104 AC1+AC2: only own-list genres are listed, Favourites first, then by rating count", async ({ page }) => {
  await seedAndOpenTaste(page);
  expect(await styles(page)).toEqual(["Action", "Science Fiction", "Comedy", "Romance"]);
  await expect(page.locator('#oaList .oarow[data-style="Horror"]')).toHaveCount(0);
  const grp = page.locator("#oaUnused");
  await expect(grp).toContainText("Genres in none of your lists");
  await expect(grp.locator('.oanever[data-style="Horror"]')).toHaveCount(0);   // collapsed
  await grp.locator(".oaunusedhd").click();
  await expect(grp.locator('.oanever[data-style="Horror"]')).toHaveCount(1);   // CAS-2106: Maybe | Never rows
});

test("CAS-2104 AC3: no alert text anywhere; the bell exists only where alerts are on", async ({ page }) => {
  await seedAndOpenTaste(page);
  await expect(page.locator("#agentsBody")).not.toContainText("No alerts");
  await expect(page.locator('#oaList .oarow[data-style="Action"] .oarowhead .oabell')).toHaveCount(1);
  await expect(page.locator('#oaList .oarow[data-style="Comedy"] .oarowhead .oabell')).toHaveCount(0);
});

test("CAS-2104 AC4: collapsed and opened header of the same genre share the header background; the opened genre is the CAS-2176 box", async ({ page }) => {
  await seedAndOpenTaste(page);
  const row = page.locator('#oaList .oarow[data-style="Comedy"]');
  const look = () => row.evaluate(r => {
    const hs = getComputedStyle(r.querySelector(".oarowwrap"));
    return { headBg: hs.backgroundColor };
  });
  const closed = await look();
  await row.locator(".oarowleft").click();
  await expect(row).toHaveClass(/oa-open/);
  expect(await look()).toEqual(closed);
  // CAS-2176 (two-box open genre) replaced the closed card's own fill/outline with the .oagbox box.
  const box = await row.locator(".oagbox").evaluate(b => { const cs = getComputedStyle(b); return { border: cs.borderTopWidth, radius: cs.borderTopLeftRadius }; });
  // WebKit at 3x snaps a 1px border to device pixels (CI reads 0.892857px), so check "about 1px", not the string "1px".
  expect(parseFloat(box.border)).toBeGreaterThan(0.8);
  expect(parseFloat(box.border)).toBeLessThanOrEqual(1);
  expect(box.radius).toBe("14px");
});

test("CAS-2104 AC5: opened genre — Lists row, Alerts switches, sub-genres suggestion → rated → others", async ({ page }) => {
  await seedAndOpenTaste(page);
  // One suggestion on Comedy (Comedy|Drama) and one rated Comedy sub-genre (Comedy|Romance); the rest are unrated.
  await page.evaluate(() => {
    const m = { tmdb_id: -2104900, title: "CAS-2104 combo film", genres: ["Comedy", "Romance"], status: ["included_streaming"] };
    MOVIES.push(m); setOpinion(m.tmdb_id, "enjoyed");
    window.tasteRecs = () => [{ style: "Comedy", keys: [{ key: "Comedy|Drama", other: "Drama", from: 0, to: -10 }] }];
    renderAgentsScreen();
  });
  const row = page.locator('#oaList .oarow[data-style="Comedy"]');
  await expect(row.locator(".oasugtag")).toContainText("1 suggestion to review");
  await row.locator(".oarowleft").click();
  await expect(row.locator(".oalistsrow")).toContainText("Partner");
  await expect(row.locator(".oalistsrow .oachip")).toHaveCount(0);   // plain text, not chips
  await expect(row.locator(".oaalertsrow .oachip")).toHaveCount(3);
  const order = () => row.locator(".oacrow").evaluateAll(rs => rs.map(r => r.dataset.key));
  const listed = await order();
  expect(listed[0]).toBe("Comedy|Drama");                  // suggestion first
  expect(listed).toContain("Comedy|Romance");              // then rated
  const link = row.locator(".oacshowall");
  await expect(link).toContainText("Show the others (");
  await link.click();
  const all = await order();
  expect(all.length).toBeGreaterThan(listed.length);
  expect(all.slice(0, listed.length)).toEqual(listed);     // the rest come after
});
