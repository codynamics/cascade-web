// CAS-2248: the Watch Train Cascade line stays inside its box at phone widths; the level bar is on its own row.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

async function setup(page, level) {
  await guestOnboarded(page);
  await page.evaluate(level => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action"], favs: [] })];
    saveCascades();
    window.CascadePersistence.pushViewField = () => {};
    const orig = knowsYou;
    knowsYou = () => ({ ...orig(), overall: level === "Just getting to know you" ? 5 : 25, level });
    watchMoodSel = "me";
    render();
  }, level);
}

const boxes = page => page.evaluate(() => {
  const r = s => { const e = document.querySelector("#cascadeLine " + s); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, cut: e.scrollWidth > e.clientWidth }; };
  const bx = document.querySelector("#cascadeLine").getBoundingClientRect();
  return { box: { l: bx.left, r: bx.right, b: bx.bottom }, name: r(".clt"), btn: r(".cla"), bar: r(".kylvbar"), x: r(".clx") };
});

for (const level of ["Just getting to know you", "Getting to know you"]) {
  test(`CAS-2248 AC1: 390px, "${level}": name, button, bar, ✕ inside the box, name not cut off, bar on its own row`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setup(page, level);
    await expect(page.locator("#cascadeLine .clx")).toBeVisible();
    const g = await boxes(page);
    for (const k of ["name", "btn", "bar", "x"]) { expect(g[k].l, k).toBeGreaterThanOrEqual(g.box.l - 0.5); expect(g[k].r, k).toBeLessThanOrEqual(g.box.r + 0.5); }
    expect(g.name.cut).toBe(false);
    expect(g.bar.t).toBeGreaterThanOrEqual(Math.max(g.name.b, g.btn.b, g.x.b) - 0.5);
    expect(g.x.r).toBeLessThanOrEqual(390);
  });
  for (const w of [375, 320]) {
    test(`CAS-2248 AC2: ${w}px, "${level}": button and ✕ inside the box`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 800 });
      await setup(page, level);
      await expect(page.locator("#cascadeLine .clx")).toBeVisible();
      const g = await boxes(page);
      for (const k of ["btn", "x", "bar"]) { expect(g[k].l, k).toBeGreaterThanOrEqual(g.box.l - 0.5); expect(g[k].r, k).toBeLessThanOrEqual(g.box.r + 0.5); }
      expect(g.x.r).toBeLessThanOrEqual(w);
    });
  }
}
