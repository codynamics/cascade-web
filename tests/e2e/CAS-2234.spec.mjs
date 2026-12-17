// CAS-2234: Database search hint fits its box and the comma tip sits visible under it, at 390px and desktop.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

for (const [name, width, height] of [["390px", 390, 844], ["desktop", 1280, 800]]) {
  test(`CAS-2234: hint fits and tip is visible under the box (${name})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await guestOnboarded(page);
    await page.locator("#findBtn").click();
    const input = page.locator("#findSearchInput");
    await expect(input).toBeVisible();
    const m = await input.evaluate((el) => {
      const cs = getComputedStyle(el);
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const hint = el.getAttribute("placeholder");
      const content = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return { hint, hintW: ctx.measureText(hint).width, content };
    });
    expect(m.hint.length).toBeGreaterThan(0);
    expect(m.hintW).toBeLessThanOrEqual(m.content);
    // the full sentence stays as the accessible name
    expect(await input.getAttribute("aria-label")).toContain("commas to combine");

    const tip = page.locator("#findSearchTip");
    await expect(tip).toBeVisible();
    await expect(tip).toHaveText("Use commas to combine, like Nolan, Damon");
    const ib = await input.boundingBox(), tb = await tip.boundingBox();
    expect(tb.y).toBeGreaterThanOrEqual(ib.y + ib.height - 1);
    const chips = page.locator("#findSvcFilt");
    if (await chips.count()) {
      const cb = await chips.boundingBox();
      expect(cb.y).toBeGreaterThanOrEqual(tb.y + tb.height - 1);
    }
    // not clipped horizontally: measure the text itself (not two rounded integers, which WebKit can disagree on)
    const r = await tip.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const t = range.getBoundingClientRect(), b = el.getBoundingClientRect();
      return { tl: t.left, tr: t.right, bl: b.left, br: b.right, vw: document.documentElement.clientWidth };
    });
    expect(r.tr - r.tl).toBeGreaterThan(0);
    expect(r.tl).toBeGreaterThanOrEqual(r.bl - 1);
    expect(r.tr).toBeLessThanOrEqual(r.br + 1);
    expect(r.tl).toBeGreaterThanOrEqual(-1);
    expect(r.tr).toBeLessThanOrEqual(r.vw + 1);
  });
}
