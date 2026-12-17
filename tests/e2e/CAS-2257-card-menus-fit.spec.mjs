// CAS-2257: the film card menus (Alert, Add to list, Rate) stay fully inside the screen at phone widths and
// text scales, with no row's text cut off; the Alerts tutorial step 2 ring stays on screen.
import { test, expect } from "@playwright/test";
import { gotoFresh } from "./helpers.mjs";

for (const width of [390, 375, 320]) {
  for (const scale of [1.12, 1.6]) {
    for (const menu of ["notify", "list", "rate"]) {
      test(`CAS-2257 AC1/2: ${menu} menu inside the screen at ${width}px, text scale ${scale}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await gotoFresh(page);
        const g = await page.evaluate(([scale, menu]) => {
          document.documentElement.style.setProperty("--ui-scale", String(scale));
          oneAgentCriteria = () => ({ styles: {} });
          oamFilmHandTouched = () => false;
          oamMoodsForFilm = () => [];
          // a film whose Alert menu carries the long "Announced · next week · opening · opening weekend" line
          const film = MOVIES.find(m => watchLevelsFor(m.id).some(l => l.key === "in_cinema" && !l.spent)) || MOVIES[0];
          document.getElementById("groups")?.remove();
          const host = document.createElement("div");
          host.id = "groups";
          host.innerHTML = cardHTML(film);
          document.body.prepend(host);
          const sel = { notify: ".ctl.notify", list: ".ctl[onclick*='openOamListPanel']", rate: ".ctl[onclick*='openWatchPanel']" }[menu];
          const btn = host.querySelector(".actions " + sel);
          if (!btn) return { missing: true };
          btn.click();
          const pop = host.querySelector(".cpop");
          if (!pop) return { nopop: true };
          const b = pop.getBoundingClientRect(), vw = document.documentElement.clientWidth;
          const cut = [...pop.querySelectorAll(".nol, .cl, .nosub, .nopt, .cseg")]
            .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className + ":" + e.textContent.trim().slice(0, 30));
          return { l: b.left, r: b.right, vw, cut, text: pop.textContent };
        }, [scale, menu]);
        expect(g.missing, "button present").toBeFalsy();
        expect(g.nopop, "menu opened").toBeFalsy();
        expect(g.l, "left edge").toBeGreaterThanOrEqual(-0.5);
        expect(g.r, "right edge").toBeLessThanOrEqual(g.vw + 0.5);
        expect(g.cut, "text cut off").toEqual([]);
        if (menu === "notify") expect(g.text).toContain("Announced · next week · opening · opening weekend");
      });
    }
  }
}
