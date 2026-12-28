// CAS-2387: Introduction step 14 ("set an alert") must describe the button it rings. On the Streaming stage the
// alert chip reads "Can Watch", so the copy has to name that label; the ring sits on the chip within 2px.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 1280, height: 900 } });
test.setTimeout(120_000);

test("CAS-2387: step 14 rings an alert control and its copy names the label shown on it (Streaming stage)", async ({ page }) => {
  await guestOnboarded(page);
  const stream = page.locator('.stagestop[data-stage="stream"]');
  if(await stream.count()) await stream.first().click();
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Tutorials" }).click();
  await page.locator('#tutorialsScreen .tutrow[onclick*="\'watch\'"]').click();
  await expect(page.locator("#tutScrim")).toHaveClass(/open/);

  const alertStep = await page.evaluate(() => tutSteps.findIndex(s => (s.sel || []).includes(".ctl.notify") && /set an alert yourself/.test(String(s.html))));
  expect(alertStep).toBeGreaterThan(-1);
  for(let i = 0; i < 40 && (await page.evaluate(() => tutIdx)) < alertStep; i++){
    await page.locator("#tutNextBtn").click();
    await page.waitForTimeout(150);
  }
  expect(await page.evaluate(() => tutIdx)).toBe(alertStep);
  await expect.poll(() => page.evaluate(() => Number(getComputedStyle(document.getElementById("tutCard")).opacity))).toBeGreaterThan(0.99);
  await page.waitForTimeout(900);

  const m = await page.evaluate(() => {
    const el = tutCurrent.els[0], r = el.getBoundingClientRect(), h = document.getElementById("tutHole").getBoundingClientRect();
    return {
      isAlert: /^Alert:/.test(el.getAttribute("title") || ""),
      label: el.querySelector(".clab").textContent.trim(),
      text: document.getElementById("tutText").textContent,
      dx: (h.left + h.width / 2) - (r.left + r.width / 2), dy: (h.top + h.height / 2) - (r.top + r.height / 2),
    };
  });
  expect(m.isAlert).toBe(true);
  if(m.label !== "Alert") expect(m.text).toContain(m.label);
  expect(Math.abs(m.dx)).toBeLessThanOrEqual(2);
  expect(Math.abs(m.dy)).toBeLessThanOrEqual(2);
});
