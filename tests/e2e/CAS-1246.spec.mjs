// CAS-1246: header — four nav items (Watch, Alerts, Find, Agents) in one row, the menu moved to the far
// right, the logo and update date hidden, and one shared "violet haze" selected style (--sel-bg/--sel-bd)
// instead of solid blue. AC1-3 and AC5 vary by phone width; AC4 and AC6-8 don't, so they run once.
import { test, expect } from "@playwright/test";
import { toShortlist, finishFlow, toListing } from "./helpers.mjs";

async function buildOnboardedAccount(page){
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
}

for(const width of [360, 390, 430]){
  test.describe(`CAS-1246 header nav at ${width} wide`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("four equal-width nav chips, the menu clears them, no sideways scroll, no logo/date", async ({ page }) => {
      await buildOnboardedAccount(page);

      // AC1
      const chips = page.locator(".hdr-actions .modechip");
      await expect(chips).toHaveCount(4);
      // Lee, 2026-11-20: on screen the row reads Taste (agentsBtn), Alerts, Watch, Database — ordered with
      // flex `order`, so check left-to-right position, not DOM order. Watch is the main item and is wider;
      // the other three stay equal.
      const ids = await chips.evaluateAll(els => [...els].sort((a, b) =>
        a.getBoundingClientRect().left - b.getBoundingClientRect().left).map(el => el.id));
      expect(ids).toEqual(["agentsBtn", "movingBtn", "moviesBtn", "findBtn"]);
      for(const id of ids) await expect(page.locator(`#${id}`)).toBeVisible();
      const w = async id => page.locator(`#${id}`).evaluate(el => el.getBoundingClientRect().width);
      const others = [await w("agentsBtn"), await w("movingBtn"), await w("findBtn")];
      expect(Math.max(...others) - Math.min(...others)).toBeLessThanOrEqual(1);
      expect(await w("moviesBtn")).toBeGreaterThan(Math.max(...others) + 10);

      // AC2
      await expect(page.locator("#navMenuBtn")).toBeVisible();
      const menuLeft = await page.locator("#navMenuBtn").evaluate(el => el.getBoundingClientRect().left);
      const lastChipRight = await page.locator("#findBtn").evaluate(el => el.getBoundingClientRect().right);
      expect(menuLeft).toBeGreaterThanOrEqual(lastChipRight);
      const docFits = await page.evaluate(() =>
        document.documentElement.scrollWidth <= document.documentElement.clientWidth);
      expect(docFits).toBe(true);

      // AC3
      const displays = await page.evaluate(() => ({
        brandlockup: getComputedStyle(document.querySelector(".brandlockup")).display,
        updated: getComputedStyle(document.querySelector("#updated")).display,
      }));
      expect(displays.brandlockup).toBe("none");
      expect(displays.updated).toBe("none");

      // AC5
      await page.locator("#navMenuBtn").click();
      await expect(page.locator("#navMenu")).toHaveClass(/open/);
      const navItemTexts = await page.locator("#navMenu .navitem").allTextContents();
      expect(navItemTexts.some(t => t.trim() === "Agents")).toBe(false);
      const firstItem = page.locator("#navMenu .navitem").first();
      // The menu now leads with Streaming Analysis (Lee, 2026-11-09/11); Movie Invites opens the next group.
      await expect(firstItem).toContainText("Streaming Analysis");
      await expect(firstItem).not.toHaveClass(/navsep/);
      const navBox = await page.locator("#navMenu").evaluate(el => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right };
      });
      expect(navBox.right).toBeLessThanOrEqual(width);
      expect(navBox.left).toBeGreaterThanOrEqual(0);
    });
  });
}

test("CAS-1246 AC4: the selected chip wears violet haze, not blue", async ({ page }) => {
  await buildOnboardedAccount(page);

  const moviesStyle = await page.locator("#moviesBtn").evaluate(el => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, bd: cs.borderTopColor };
  });
  expect(moviesStyle.bg).toBe("rgba(124, 92, 255, 0.2)");
  expect(moviesStyle.bd).toBe("rgba(140, 112, 255, 0.62)");

  const findStyle = await page.locator("#findBtn").evaluate(el => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, bd: cs.borderTopColor };
  });
  expect(findStyle.bg).not.toBe("rgba(124, 92, 255, 0.2)");
  expect(findStyle.bd).not.toBe("rgba(140, 112, 255, 0.62)");
});

test("CAS-1246 AC6: tapping Agents opens the screen and lights the chip; Watch closes it again", async ({ page }) => {
  await buildOnboardedAccount(page);

  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator("#agentsBtn")).toHaveClass(/active/);
  await expect(page.locator("#agentsBtn")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#moviesBtn")).not.toHaveClass(/active/);

  await page.locator("#moviesBtn").click();
  await expect(page.locator("#agentsScreen")).not.toHaveClass(/open/);
  await expect(page.locator("#agentsBtn")).not.toHaveClass(/active/);
  await expect(page.locator("#agentsBtn")).not.toHaveAttribute("aria-pressed", "true");
});

test("CAS-1246 AC7: the tutorial's Agents step anchors to the Agents chip, not a menu", async ({ page }) => {
  await buildOnboardedAccount(page);

  // tutorialCardDefs() was replaced by the TOUR_STEPS script; its Agents step is the one that points at #agentsBtn.
  const step = await page.evaluate(() => TOUR_STEPS.find(s => (s.sel || []).includes("#agentsBtn")));
  expect(step).toBeTruthy();
  expect(step.sel).toEqual(["#agentsBtn"]);
  expect(step.text).toMatch(/^Lists/);   // CAS-2103 vocabulary pass renamed "Agents —" to "Lists —"
  expect(step.text).not.toMatch(/\bmenu\b/);
});

test("CAS-1246 AC8: the saving dot sits inside the header, clear of every chip", async ({ page }) => {
  await buildOnboardedAccount(page);

  await page.locator("#savingDot").evaluate(el => el.classList.add("show"));
  const rects = await page.evaluate(() => {
    const rect = el => {
      const r = el.getBoundingClientRect();
      return { top: r.top, left: r.left, right: r.right, bottom: r.bottom };
    };
    return {
      dot: rect(document.querySelector("#savingDot")),
      header: rect(document.querySelector("header")),
      chips: [...document.querySelectorAll(".hdr-actions .modechip")].map(rect),
    };
  });
  expect(rects.dot.left).toBeGreaterThanOrEqual(rects.header.left);
  expect(rects.dot.right).toBeLessThanOrEqual(rects.header.right);
  expect(rects.dot.top).toBeGreaterThanOrEqual(rects.header.top);
  expect(rects.dot.bottom).toBeLessThanOrEqual(rects.header.bottom);
  for(const c of rects.chips){
    const overlaps = rects.dot.left < c.right && rects.dot.right > c.left &&
      rects.dot.top < c.bottom && rects.dot.bottom > c.top;
    expect(overlaps).toBe(false);
  }
});
