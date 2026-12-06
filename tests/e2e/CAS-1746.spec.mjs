// CAS-1746: at every step of the Database tutorial the only ringed elements are that step's targets;
// step 1 rings the Database tab alone, never Taste, Alerts or Watch.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-1746: Database tutorial rings only each step's own targets", async ({ page }) => {
  await guestOnboarded(page);
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Tutorials" }).click();
  await page.locator(`#tutorialsScreen .tutrow[onclick*="'database'"]`).click();
  await expect(page.locator("#tutScrim")).toHaveClass(/open/);
  let last = -1;
  for(let n = 0; n < 6; n++){
    // A step whose anchor does not resolve is skipped (CAS-976), e.g. the service filter when the guest has no
    // streaming services, so wait for the index to move on rather than for a fixed number.
    await expect.poll(() => page.evaluate(() => tutIdx)).toBeGreaterThan(last);
    const i = await page.evaluate(() => tutIdx);
    last = i;
    await expect.poll(() => page.evaluate(() => tutCurrent && tutCurrent.els.length)).toBeGreaterThan(0);
    await page.waitForTimeout(1800);
    const r = await page.evaluate(() => ({
      ids: tutCurrent.els.map(e => e.id),
      tabs: ["moviesBtn", "movingBtn", "findBtn", "agentsBtn"].filter(id => tutCurrent.els.some(e => e.id === id)),
    }));
    if(i === 0) expect(r.tabs).toEqual(["findBtn"]);
    else expect(r.tabs).not.toContain("moviesBtn");
    expect(r.tabs).not.toContain("movingBtn");
    expect(r.tabs).not.toContain("agentsBtn");
    if(!(await page.locator("#tutNextBtn").isVisible()) || (await page.evaluate(() => tutIdx)) >= (await page.evaluate(() => tutSteps.length)) - 1) break;
    await page.locator("#tutNextBtn").click();
  }
});
