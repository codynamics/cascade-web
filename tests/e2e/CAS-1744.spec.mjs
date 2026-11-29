// CAS-1744: Database tutorial step 4 must not point at buttons the spotlit "Where it lists" panel doesn't show.
// The spotlight goes to the first result whose panel has a button; the step text names the controls that panel offers.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-1744: Database tutorial step 4 spotlights a panel carrying the controls the step names", async ({ page }) => {
  await guestOnboarded(page);
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Tutorials" }).click();
  await page.locator(`#tutorialsScreen .tutrow[onclick*="'database'"]`).click();
  await expect(page.locator("#tutScrim")).toHaveClass(/open/);
  // Step 3 (service filter) is skipped when the account has no services, so walk by text, not by index.
  for(let i = 0; i < 5 && !/which of your lists/.test(await page.locator("#tutCard").innerText()); i++){
    await page.locator("#tutNextBtn").click();
    await expect.poll(() => page.evaluate(() => tutIdx)).toBeGreaterThan(i);
  }
  await expect(page.locator("#tutCard")).toContainText("which of your lists");
  await expect(page.locator("#findListWrap .wilpanel").first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => tutCurrent && tutCurrent.els.length)).toBeGreaterThan(0);
  const r = await page.evaluate(() => {
    const el = tutCurrent.els[0];
    return {
      isPanel: el.classList.contains("wilpanel"),
      anyHasBtn: [...document.querySelectorAll("#findListWrap .wilbtn")].some(b => /^(Show in Watch|Add it to)/.test(b.textContent.trim())),
      btns: [...el.querySelectorAll(".wilbtn")].map(b => b.textContent.trim()),
      text: document.getElementById("tutCard").innerText,
    };
  });
  expect(r.isPanel).toBe(true);
  // If any result offers a button, the spotlit one does, and it is one the step text names.
  if(r.anyHasBtn){
    expect(r.btns.length).toBeGreaterThan(0);
    expect(r.btns.some(b => /^Show in Watch|^Add it to/.test(b))).toBe(true);
  }
  expect(r.text).toContain("Show in Watch");
});
