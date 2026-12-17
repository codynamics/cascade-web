// CAS-2266: a background repaint (reconcilePatchSettledList, what render() runs on a settled list) never closes
// or moves an open card menu (Alert, Add to list, Rate, services); the held card catches up once the menu closes.
import { test, expect } from "@playwright/test";
import { gotoFresh } from "./helpers.mjs";

const MENUS = ["notify", "list", "rate", "services"];

for (const menu of MENUS) {
  test(`CAS-2266 AC1-4: ${menu} menu survives a background repaint at 390px`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoFresh(page);
    const r = await page.evaluate(async menu => {
      oneAgentCriteria = () => ({ styles: {} });
      oamFilmHandTouched = () => false;
      oamMoodsForFilm = () => [];
      const withSvc = MOVIES.filter(m => cardHTML(m).includes("svcbtn"));
      const pool = menu === "services" ? withSvc : MOVIES;
      const a = pool[0], b = pool.find(m => m.tmdb_id !== a.tmdb_id && cardHTML(m).length);
      if (!a || !b) return { nofilms: true };
      document.getElementById("groups")?.remove();
      const host = document.createElement("div");
      host.id = "groups";
      host.innerHTML = cardHTML(a) + cardHTML(b);
      document.body.prepend(host);
      watchSettledNavKey = "x"; watchListFilled = true;
      const tick = () => new Promise(res => setTimeout(res, 20));
      const cardA = () => document.getElementById("card-" + a.tmdb_id);
      const cardB = () => document.getElementById("card-" + b.tmdb_id);
      const sel = {
        notify: ".actions .ctl.notify", list: ".actions .ctl[onclick*='openOamListPanel']",
        rate: ".actions .ctl[onclick*='openWatchPanel']", services: ".svcbtn",
      }[menu];
      const btn = cardA().querySelector(sel);
      if (!btn) return { missing: true };
      btn.click();
      const openEl = () => menu === "services" ? cardA().querySelector(".wtw") : cardA().querySelector(".cpop");
      const isOpen = () => menu === "services" ? !!cardA().querySelector(".wtw.open") : !!cardA().querySelector(".cpop");
      const popBefore = openEl();
      const rectBefore = popBefore.getBoundingClientRect();
      const out = { openedFirst: isOpen() };
      // AC1: repaint with no data change
      reconcilePatchSettledList(); await tick();
      out.ac1Open = isOpen();
      out.ac1Same = openEl() === popBefore && popBefore.isConnected;
      const rectAfter = openEl().getBoundingClientRect();
      out.ac1Moved = Math.abs(rectAfter.top - rectBefore.top) + Math.abs(rectAfter.left - rectBefore.left);
      // AC2 + AC3: data change to the open film and to the other film
      const aOld = a.title, bOld = b.title;
      a.title = "ZZ open film changed"; b.title = "ZZ other film changed";
      reconcilePatchSettledList(); await tick();
      out.ac2StillOpen = isOpen() && openEl() === popBefore;
      out.ac2HeldOld = !cardA().textContent.includes("ZZ open film changed");
      out.ac3OtherUpdated = cardB().textContent.includes("ZZ other film changed");
      // close it
      if (menu === "services") btn.click(); else closeWatchPanel();
      await new Promise(res => setTimeout(res, 120));
      out.closed = !isOpen();
      out.ac2CaughtUp = cardA().textContent.includes("ZZ open film changed");
      out.ac4 = {
        popopen: document.querySelectorAll(".card.popopen").length,
        ctlOpen: document.querySelectorAll(".ctl.open, .svcbtn.open, .wtw.open").length,
        cpop: document.querySelectorAll(".cpop").length,
        held: watchPatchHeld,
      };
      a.title = aOld; b.title = bOld;
      return out;
    }, menu);
    expect(r.nofilms, "two films").toBeFalsy();
    expect(r.missing, "button present").toBeFalsy();
    expect(r.openedFirst, "menu opened").toBe(true);
    expect(r.ac1Open, "AC1 menu still open").toBe(true);
    expect(r.ac1Same, "AC1 same menu node").toBe(true);
    expect(r.ac1Moved, "AC1 menu did not move").toBeLessThan(1);
    expect(r.ac2StillOpen, "AC2 menu stays open on data change").toBe(true);
    expect(r.ac2HeldOld, "AC2 card held while open").toBe(true);
    expect(r.ac3OtherUpdated, "AC3 other card updates").toBe(true);
    expect(r.closed, "menu closed").toBe(true);
    expect(r.ac2CaughtUp, "AC2 card updated after close").toBe(true);
    expect(r.ac4, "AC4 no stale state").toEqual({ popopen: 0, ctlOpen: 0, cpop: 0, held: false });
  });
}
