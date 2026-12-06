// CAS-1787: the Tutorials screen shows "Started" / "✓ Watched" per tour (tutSeen {started, completed}).
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function openTutorialsScreen(page){
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Tutorials" }).click();
  await expect(page.locator("#tutorialsScreen")).toHaveClass(/open/);
}
const row = (page, key) => page.locator(`#tutorialsScreen .tutrow[onclick*="'${key}'"]`);

test("CAS-1787 AC1: a fresh account's Tutorials rows carry no chip", async ({ page }) => {
  await guestOnboarded(page);
  await page.evaluate(() => { tutSeenMap = {}; });
  await openTutorialsScreen(page);
  await expect(page.locator("#tutorialsScreen .tutrow").first()).toBeVisible();
  await expect(page.locator("#tutorialsScreen .tutchip")).toHaveCount(0);
});

test("CAS-1787 AC2: skipping the Lists tour at step 2 leaves it Started", async ({ page }) => {
  await guestOnboarded(page);
  await openTutorialsScreen(page);
  await row(page, "moods").click();
  await expect(page.locator("#tutScrim")).toHaveClass(/open/);
  await page.locator("#tutNextBtn").click();
  await expect.poll(() => page.evaluate(() => tutIdx)).toBeGreaterThanOrEqual(1);
  await page.locator("#tutSkipBtn").click();
  await expect(page.locator("#tutScrim")).not.toHaveClass(/open/);
  await openTutorialsScreen(page);
  await expect(row(page, "moods").locator(".tutchip")).toHaveText("Started");
  expect(await page.evaluate(() => tutSeenMap.moods.completed)).toBeFalsy();
  // The sub-line stays within two lines.
  const h = await row(page, "moods").locator("small").evaluate(e => e.getBoundingClientRect().height);
  expect(h).toBeLessThanOrEqual(2 * 12.5 * 1.4);
});

test("CAS-1787 AC3: finishing the Watch tour with Done shows ✓ Watched in the ✓ Added cyan", async ({ page }) => {
  test.slow();
  await guestOnboarded(page);
  await openTutorialsScreen(page);
  await row(page, "watch").click();
  await expect(page.locator("#tutScrim")).toHaveClass(/open/);
  for(let i = 0; i < 80; i++){
    if(!(await page.locator("#tutScrim").evaluate(e => e.classList.contains("open")))) break;
    await page.locator("#tutNextBtn").click();
  }
  await expect(page.locator("#tutScrim")).not.toHaveClass(/open/);
  await openTutorialsScreen(page);
  const chip = row(page, "watch").locator(".tutchip");
  await expect(chip).toHaveText("✓ Watched");
  const chipColour = await chip.evaluate(e => getComputedStyle(e).color);
  const addedColour = await page.evaluate(() => {
    const host = document.getElementById("oafScreen") || document.body;
    const t = document.createElement("div"); t.className = "whotile lit";
    const s = document.createElement("span"); s.className = "whostat"; t.appendChild(s); host.appendChild(t);
    const c = getComputedStyle(s).color; t.remove(); return c;
  });
  expect(chipColour).toBe(addedColour);
  // Replaying keeps it Watched.
  expect(await page.evaluate(() => tutStatusOf("watch"))).toBe("completed");
});

test("CAS-1787 AC4: an old {played:true} record shows Started, never ✓ Watched", async ({ page }) => {
  await guestOnboarded(page);
  await page.evaluate(() => { tutSeenMap = {}; tutAdoptSeen({ agent: { played: true, dismissed: 0, shown: 0 } }); });
  await openTutorialsScreen(page);
  await expect(row(page, "agent").locator(".tutchip")).toHaveText("Started");
});
