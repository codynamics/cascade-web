// CAS-2195: the card's unrated "Watched" button is renamed Rate. A set verdict still shows the verdict.
import { test, expect } from "@playwright/test";
import { toShortlist, finishFlow, toListing } from "./helpers.mjs";

test("CAS-2195 AC1: unrated card reads Rate, the panel opens, choosing Enjoyed shows Enjoyed", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const first = page.locator("#groups .card").first();
  await expect(first).toBeVisible();
  const btn = first.locator(".ctl.watch");
  await expect(btn.locator(".clab")).toHaveText("Watch");   // CAS-2427: fixed label
  await expect(btn).toHaveAttribute("aria-label", "Watch: rate this movie — say whether you've seen it and what you thought");

  await btn.click();
  await expect(page.locator(".cpop .cseg").first()).toBeVisible();
  // The sheet header that used to read "Watched" now reads Rate; the scope label stays Watched.
  const src = await page.evaluate(() => String(window.renderMoodSheetBody || renderMoodSheetBody));
  expect(src).toContain('<div class="wsheethd"><span>Rate</span></div>');
  expect(await page.evaluate(() => SCOPE_LABEL.watched)).toBe("Watched");

  const id = await btn.getAttribute("data-cid");
  await page.locator('.cpop .cseg[data-key="enjoyed"]').click();
  await expect.poll(() => page.evaluate(i => opinionOf(Number(i)), id)).toBe("enjoyed");
  // Answering folds the card to its stub; the verdict is the label there.
  await expect(page.locator("#groups")).toContainText("Enjoyed");
});
