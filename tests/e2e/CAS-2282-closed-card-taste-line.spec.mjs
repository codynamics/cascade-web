// CAS-2282: a closed signed-in card keeps its scores row (taste line, Gem tag, Train tag) visible even with no
// award mark or badge, and hides the row only when it would be empty. Uses the page's real CSS on probe markup.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function rowDisplay(page, inner) {
  return page.evaluate((html) => {
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `<div class="ctop hasmatch"><div class="mrow r-scores">${html}</div></div>`;
    document.body.appendChild(card);
    const row = card.querySelector(".r-scores");
    const d = getComputedStyle(row).display;
    card.remove();
    return d;
  }, inner);
}

test("CAS-2282: closed card with a taste change and no badge shows the taste line", async ({ page }) => {
  await guestOnboarded(page);
  expect(await rowDisplay(page, `<div class="mrow r-prov up">▲5 from your taste · public score 92</div>`)).not.toBe("none");
});

test("CAS-2282: closed card with a Gem tag or a Train tag keeps its row", async ({ page }) => {
  await guestOnboarded(page);
  expect(await rowDisplay(page, `<div class="mrow r-gem"><span class="gemtag">◆ Gem for you</span></div>`)).not.toBe("none");
  expect(await rowDisplay(page, `<div class="mrow r-teach">Train tag</div>`)).not.toBe("none");
});

test("CAS-2282: closed card with nothing to show in the row still hides it", async ({ page }) => {
  await guestOnboarded(page);
  expect(await rowDisplay(page, ``)).toBe("none");
});
