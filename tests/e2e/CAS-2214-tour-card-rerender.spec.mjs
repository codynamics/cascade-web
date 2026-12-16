// CAS-2214: re-rendering the Watch list while a card step of the Introduction is showing replaces the film card
// and its buttons; the kept targets then measured 0x0 and the ring/bubble fell to the top-left corner. After the
// re-render every card step must put its ring back on the NEW card's target within 500ms. Fails on be1ef94.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-2214: every card step of the Introduction recovers its ring after the Watch list re-renders", async ({ page }) => {
  await guestOnboarded(page);
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Tutorials" }).click();
  await page.locator('#tutorialsScreen .tutrow[onclick*="\'watch\'"]').click();
  await expect(page.locator("#tutScrim")).toHaveClass(/open/);
  const total = await page.evaluate(() => tutSteps.length);
  let checked = 0;
  for (let i = 0; i < total; i++) {
    const isCard = await page.evaluate(() => tutSteps[tutIdx].scope === "card");
    if (isCard) {
      await expect.poll(() => page.evaluate(() => Number(getComputedStyle(document.getElementById("tutCard")).opacity)), { timeout: 10000 }).toBeGreaterThan(0.99);
      await expect.poll(() => page.evaluate(() => tutBeatBusy), { timeout: 10000 }).toBe(false);
      await page.waitForTimeout(500);
      const swapped = await page.evaluate(() => {
        const old = tourCardEl; watchSettledNavKey = null; render();   // a settled list is only patched in place; clearing the nav key forces the full rebuild that replaces the cards
        return { oldGone: !!old && !old.isConnected };
      });
      expect(swapped.oldGone, "render() replaced the tour film card (step " + i + ")").toBe(true);
      await expect.poll(() => page.evaluate(() => {
        const els = (tutCurrent && tutCurrent.els) || [];
        if (!els.length || !els.every(e => e.isConnected)) return "stale targets";
        const u = els.map(e => e.getBoundingClientRect());
        const L = Math.min(...u.map(r => r.left)), T = Math.min(...u.map(r => r.top)), R = Math.max(...u.map(r => r.right)), B = Math.max(...u.map(r => r.bottom));
        const h = document.getElementById("tutHole").getBoundingClientRect();
        if (h.width < 4 || h.height < 4) return "empty ring " + h.left + "," + h.top;
        const ok = h.left <= L + 0.5 && h.top <= T + 0.5 && h.right >= R - 0.5 && h.bottom >= B - 0.5;
        return ok ? "ok" : "ring off target";
      }), { timeout: 500, message: "ring back on the new card's target, step " + i }).toBe("ok");
      checked++;
    }
    await page.evaluate(() => tutorialAdvance(1));
    await page.waitForTimeout(300);
  }
  expect(checked, "the Introduction has card steps").toBeGreaterThanOrEqual(5);
});
