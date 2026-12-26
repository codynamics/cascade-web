// CAS-2289: the Gem (r-gem) line is quiet grey, one line tall.
// Uses the page's real CSS and builders on a probe card.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-2289: quiet Gem line", async ({ page }) => {
  await guestOnboarded(page);
  const out = await page.evaluate(() => {
    const host = document.createElement("div");
    host.className = "card";
    host.innerHTML = `<div class="ctop hasmatch"><div class="mrow r-scores">
      <div class="mrow r-gem"><span class="gemtag"><i>◆</i> Gem · few have seen it</span></div></div></div>`;
    document.body.appendChild(host);
    const gem = host.querySelector(".r-gem"), tag = host.querySelector(".gemtag");
    const gs = getComputedStyle(tag);
    const res = {
      gemText: gem.textContent.replace(/\s+/g, " ").trim(),
      gemBorder: gs.borderTopWidth, gemBg: gs.backgroundColor, gemH: gem.getBoundingClientRect().height,
      diamond: getComputedStyle(tag.querySelector("i")).color,
    };
    host.remove();
    return res;
  });
  expect(out.gemText).toBe("◆ Gem · few have seen it");
  expect(out.gemBorder).toBe("0px");
  expect(out.gemBg).toBe("rgba(0, 0, 0, 0)");
  expect(out.diamond).toBe("rgb(94, 234, 212)");
  expect(out.gemH).toBeLessThanOrEqual(20);
});
