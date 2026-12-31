// CAS-2227 / CAS-2233: on a closed film card the three button labels (alert, Add to list, Rate) are whole
// (scrollWidth <= clientWidth) at 390px and 402px, in the default "Alert" state, the real "Can Watch" state
// (filmNotifyState(...).current true) and each hand-picked level; the buttons keep one height and fill the row.
import { test, expect } from "@playwright/test";
import { gotoFresh } from "./helpers.mjs";

for (const width of [390, 402]) {
  test(`CAS-2233: closed card labels are not clipped at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await gotoFresh(page);
    const rows = await page.evaluate(() => {
      oneAgentCriteria = () => ({ styles: {} });
      oamFilmHandTouched = () => false;
      oamMoodsForFilm = () => [];
      const realState = filmNotifyState, realSrc = filmWatchSource;
      const states = [{ name: "Alert", st: null }, { name: "Can Watch", st: { on: 1, total: 1, current: true, key: null } }];
      for (const k of Object.keys(WATCH_LEVEL_SHORT_LABEL))
        states.push({ name: WATCH_LEVEL_SHORT_LABEL[k], st: { on: 1, total: 1, current: false, key: k }, manual: true });
      const out = [];
      for (const s of states) {
        filmNotifyState = s.st ? () => s.st : realState;
        filmWatchSource = s.manual ? () => "manual" : realSrc;
        document.getElementById("groups")?.remove();
        const host = document.createElement("div");
        host.id = "groups";
        host.innerHTML = cardHTML(MOVIES[0]);
        document.body.prepend(host);
        const btns = [...host.querySelectorAll(".actions .ctl")];
        const row = host.querySelector(".actions");
        const rowR = row.getBoundingClientRect();
        const last = btns[btns.length - 1].getBoundingClientRect();
        out.push({ name: s.name,
          labs: [...host.querySelectorAll(".actions .cmini .clab")].map(l => ({ t: l.textContent, sw: l.scrollWidth, cw: l.clientWidth })),
          heights: [...host.querySelectorAll(".actions .cmini")].map(e => e.offsetHeight),
          gap: Math.round(rowR.right - last.right) });
      }
      filmNotifyState = realState; filmWatchSource = realSrc;
      return out;
    });
    for (const r of rows) {
      expect(r.labs.length, r.name).toBeGreaterThanOrEqual(3);
      for (const l of r.labs) expect(l.sw, `${r.name}: "${l.t}" clipped`).toBeLessThanOrEqual(l.cw + 1);   // 1px: scrollWidth rounds a fractional text width up, clientWidth rounds the box down (the fault being guarded is 7px)
      expect(new Set(r.heights).size, r.name).toBe(1);
      expect(r.gap, `${r.name}: row filled`).toBeLessThanOrEqual(2);
    }
    expect(rows.find(r => r.name === "Can Watch").labs[0].t).toBe("Alert");   // CAS-2427: fixed label
    expect(rows[0].labs.map(l => l.t)).toContain("List");
  });
}
