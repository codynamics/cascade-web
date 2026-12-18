// CAS-2288: a card's provenance line names the film's one sub-genre with the same number Taste shows for that row.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-2288: provenance line = the Taste row's pair and number; a 0 pair shows no line", async ({ page }) => {
  await guestOnboarded(page);
  const out = await page.evaluate(() => {
    const c = oneAgentCriteria() || null;
    window.oneAgentProfile = () => ({ baseline: 0, pairs: { "Action|Adventure": { primary: "Action", other: "Adventure", sum: 1, n: 3 } } });
    window.oneComboAdj = key => (key === "Action|Adventure" ? 8 : 0);
    const film = { tmdb_id: 99028801, title: "CAS-2288 A", genres: ["Action", "Adventure", "Drama"], status: ["included_streaming"], wm_user_rating: 7.2, wm_critic_score: null };
    const zero = { tmdb_id: 99028802, title: "CAS-2288 B", genres: ["Action", "Comedy"], status: ["included_streaming"], wm_user_rating: 7.2, wm_critic_score: null };
    const rowAdj = oneComboAdj("Action|Adventure");
    const s = oneScoreParts(film);
    const html = oneProvenanceHTML(film);
    const stepsHTML = oaComboStepsHTML("Action", { key: "Action|Adventure", other: "Adventure", n: 3, overridden: false, never: false, points: rowAdj });
    return { hasC: !!c, rowAdj, diff: s.value - s.public, html, zeroHtml: oneProvenanceHTML(zero), stepsHTML };
  });
  expect(out.rowAdj).toBe(8);
  if (out.hasC) {
    expect(out.diff).toBe(8);
    expect(out.html).toContain("<b>▲8</b> Action · Adventure · public score");
    expect(out.zeroHtml).not.toContain("r-prov");
  }
  expect(out.stepsHTML).toContain(">+8</button>");
  expect(out.stepsHTML).not.toContain("oacval");
});
