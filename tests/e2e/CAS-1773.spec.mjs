// CAS-1773: the done screen's list chips follow the order the lists are saved in (= the Watch list bar), and no
// chip row holds a single chip.
import { test, expect } from "@playwright/test";
import { freshApp } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

for(const person of ["Tom Cruise", ""]){
  test(`CAS-1773: done chips in app order, no lone chip (person=${person || "none"})`, async ({ page }) => {
    await freshApp(page);
    await page.evaluate(person => {
      window.oafOpen();
      window.oneAgentBuildDraft = () => {
        const ages = ["M", "MA 15+", "R 18+"];
        const svc = PRIMARY_SUB_SERVICES[0];
        return { styles: {}, name: "", moods: oneAgentStarterMoods({ partner: true, kids: true, topSvc: svc, person }, ages) };
      };
      oafStep = "done"; oafPaint();
    }, person);
    const chips = page.locator("#oafInner .oafdmood");
    const expected = await page.evaluate(person => oneAgentStarterMoods({ partner: true, kids: true, topSvc: PRIMARY_SUB_SERVICES[0], person }, ["M"]).map(m => m.name), person);
    await expect(chips).toHaveText(expected);
    expect(expected.slice(0, 4)).toEqual(["Cinema releases", "Me", "Partner", "Family"]);
    if(person) expect(expected[expected.length - 1]).toBe("Tom Cruise");
    const tops = await chips.evaluateAll(els => els.map(e => e.offsetTop));
    const counts = Object.values(tops.reduce((a, t) => ((a[t] = (a[t] || 0) + 1), a), {}));
    if(counts.length > 1) expect(counts.every(n => n >= 2)).toBe(true);
  });
}
