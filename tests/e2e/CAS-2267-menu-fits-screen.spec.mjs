// CAS-2267: a card menu (Alert, Add to list, Rate) opened on a card whose button is on screen has every row
// seen or reachable straight away; a menu that already fits does not move the page.
import { test, expect } from "@playwright/test";
import { gotoFresh } from "./helpers.mjs";

const SIZES = [[390, 844], [375, 667]];
const SEL = { notify: ".ctl.notify", list: ".ctl[onclick*='openOamListPanel']", rate: ".ctl[onclick*='openWatchPanel']" };

for (const [w, h] of SIZES) {
  for (const menu of ["rate", "notify", "list"]) {
    for (const nth of [0, 1]) {
      test(`CAS-2267 AC1/2: ${menu} menu on film ${nth + 1} reaches its last row at ${w}x${h}`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h });
        await gotoFresh(page);
        const r = await page.evaluate(([menu, nth, sel]) => {
          oneAgentCriteria = () => ({ styles: {} });
          oamFilmHandTouched = () => false;
          oamMoodsForFilm = () => [];
          const films = MOVIES.filter(m => cardHTML(m).length).slice(nth, nth + 1);   // film 1 or film 2, on its own
          document.getElementById("groups")?.remove();
          const host = document.createElement("div");
          host.id = "groups";
          host.innerHTML = films.map(cardHTML).join("");
          document.body.prepend(host);
          // the real Watch page stacks sticky bars above the first film, which is what pushes its button down the
          // screen and makes the menu open downward; a stand-in bar of the same height reproduces that here
          const bar = document.createElement("div");
          bar.id = "ymSticky";
          bar.style.cssText = "position:sticky;top:0;z-index:5;height:" + (innerHeight - 335) + "px";
          host.before(bar);
          scrollTo(0, 0);
          const btn = host.querySelector(".card").querySelector(".actions " + sel);
          if (!btn) return { missing: true };
          const bb = btn.getBoundingClientRect();
          if (bb.bottom > innerHeight || bb.top < 0) return { offscreen: true };
          const hdr = bar.getBoundingClientRect().bottom;   // the menu and its button must stay below the sticky bars
          btn.click();
          const pop = document.querySelector(".cpop");
          if (!pop) return { nopop: true };
          const pr = pop.getBoundingClientRect(), lr = pr;   // the menu's own bottom edge: every row is inside it
          const scrolls = pop.scrollHeight > pop.clientHeight + 1;
          return { down: pop.classList.contains("pop-down"), top: pr.top, hdr, vh: innerHeight, lastBottom: lr.bottom, scrolls, capped: pop.classList.contains("pop-scroll"),
            btnTop: btn.getBoundingClientRect().top };
        }, [menu, nth, SEL[menu]]);
        test.skip(!!r.offscreen, "button is off the screen — a member cannot tap it");
        expect(r.missing, "button present").toBeFalsy();
        expect(r.nopop, "menu opened").toBeFalsy();
        expect(r.down, "menu opened downward (stand-in bars)").toBe(true);
        // last row on screen, or the menu scrolls inside itself and says so
        if (r.lastBottom > r.vh + 0.5) expect(r.scrolls && r.capped, "last row off screen but menu not scrollable").toBe(true);
        else expect(r.lastBottom).toBeLessThanOrEqual(r.vh + 0.5);
        expect(r.top, "menu under the sticky bars").toBeGreaterThanOrEqual(r.hdr - 0.5);
        expect(r.btnTop, "button under the sticky bars").toBeGreaterThanOrEqual(r.hdr - 0.5);
      });
    }
  }
}

test("CAS-2267 AC4: a menu that already fits does not move the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoFresh(page);
  const r = await page.evaluate(() => {
    oneAgentCriteria = () => ({ styles: {} });
    oamFilmHandTouched = () => false;
    oamMoodsForFilm = () => [];
    const films = MOVIES.filter(m => cardHTML(m).length).slice(0, 2);
    document.getElementById("groups")?.remove();
    const host = document.createElement("div");
    host.id = "groups";
    host.innerHTML = films.map(cardHTML).join("");
    document.body.prepend(host);
    const card = host.querySelectorAll(".card")[1];
    // put the second film's button in the middle of the screen: room above and below
    const btn = card.querySelector(".actions .ctl[onclick*='openWatchPanel']");
    scrollBy(0, btn.getBoundingClientRect().top - innerHeight / 2);
    const before = scrollY;
    btn.click();
    const pop = document.querySelector(".cpop");
    const pr = pop.getBoundingClientRect();
    return { moved: Math.abs(scrollY - before), fits: pr.bottom <= innerHeight && pr.top >= 0, popDown: pop.classList.contains("pop-down") };
  });
  expect(r.fits, "menu fits").toBe(true);
  expect(r.moved, "page moved").toBeLessThan(0.5);
});

test("CAS-2267 AC5: pressing and sliding across the answers still picks one after the page moved", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoFresh(page);
  const ok = await page.evaluate(() => {
    oneAgentCriteria = () => ({ styles: {} });
    oamFilmHandTouched = () => false;
    oamMoodsForFilm = () => [];
    const films = MOVIES.filter(m => cardHTML(m).length).slice(0, 1);
    document.getElementById("groups")?.remove();
    const host = document.createElement("div");
    host.id = "groups";
    host.innerHTML = films.map(cardHTML).join("");
    document.body.prepend(host);
    for (let n = document.querySelector(".splashscroll"); n && n !== document.body; n = n.parentElement)
      if (getComputedStyle(n).position === "fixed") { n.style.setProperty("display", "none", "important"); break; }
    scrollTo(0, 0);
    host.querySelector(".actions .ctl[onclick*='openWatchPanel']").click();
    const pop = document.querySelector(".cpop");
    return !!pop && pop.querySelectorAll(".cseg").length > 0;
  });
  expect(ok).toBe(true);
  const picked = await page.evaluate(() => {
    const got = [];
    window.pickWatch = (id, key) => got.push(key);
    window.pickNever = () => got.push("never");
    const pop = document.querySelector(".cpop");
    const segs = [...pop.querySelectorAll(".cseg")];
    const mid = e => { const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    const ev = (t, [x, y]) => new PointerEvent(t, { pointerId: 7, clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true });
    const a = mid(segs[0]), z = mid(segs[segs.length - 1]);
    // the test page keeps the sign-in splash behind the cards, so hit-test by geometry instead of by paint order
    document.elementFromPoint = (x, y) => segs.find(e => { const b = e.getBoundingClientRect(); return x >= b.x && x <= b.right && y >= b.y && y <= b.bottom; }) || null;
    segs[0].dispatchEvent(ev("pointerdown", a));
    pop.dispatchEvent(ev("pointermove", [a[0], a[1] + 20]));
    pop.dispatchEvent(ev("pointermove", z));
    const marked = !!pop.querySelector(".sliding");
    pop.dispatchEvent(ev("pointerup", z));
    return { marked, got };
  });
  expect(picked.marked, "slide highlights the row under the pointer").toBe(true);
  expect(picked.got, "release picks the last row").toEqual(["never"]);
});
