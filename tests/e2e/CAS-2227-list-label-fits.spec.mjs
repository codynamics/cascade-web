// CAS-2227: the "Add to list" label on a closed film card is whole (scrollWidth <= clientWidth) at 390px, and the
// three buttons on the row keep one height.
import { test, expect } from "@playwright/test";
import { gotoFresh } from "./helpers.mjs";

test("CAS-2227: closed card's Add to list label is not clipped at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoFresh(page);
  const r = await page.evaluate(() => {
    oneAgentCriteria = () => ({ styles: {} });
    oamFilmHandTouched = () => false;
    oamMoodsForFilm = () => [];
    const host = document.createElement("div");
    host.id = "groups";
    host.innerHTML = cardHTML(MOVIES[0]);
    document.body.prepend(host);
    const lab = host.querySelector(".actions .ctl.oamlist .clab");
    return { text: lab.textContent, sw: lab.scrollWidth, cw: lab.clientWidth,
      heights: [...host.querySelectorAll(".actions .cmini")].map(e => e.offsetHeight) };
  });
  expect(r.text).toBe("Add to list");
  expect(r.sw).toBeLessThanOrEqual(r.cw);
  expect(r.heights.length).toBe(3);
  expect(new Set(r.heights).size).toBe(1);
});
