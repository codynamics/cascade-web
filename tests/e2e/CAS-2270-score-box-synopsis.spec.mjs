// CAS-2270: on an open one-agent film card whose score has been moved up or down by taste, no line of the
// synopsis sits under the score box (.qpub) or its dashed outline (.qghost). Closed cards and cards with no
// adjustment keep the height they had.
import { test, expect } from "@playwright/test";
import { gotoFresh } from "./helpers.mjs";

const SIZES = [[390, 844], [320, 568]];

async function measure(page, adj, withoutFix = false) {
  return page.evaluate(([adj, withoutFix]) => {
    document.getElementById("cas2270-off")?.remove();
    if (withoutFix) {   // the same cards with this ticket's rule switched off, for the before/after height comparison
      const st = document.createElement("style");
      st.id = "cas2270-off";
      st.textContent = ".card.expanded .ctop .synopsis{padding-top:0 !important}";
      document.head.appendChild(st);
    }
    window.CascadePersistence = Object.assign(window.CascadePersistence || {}, { accountActive: () => true });
    oneAgentCriteria = () => ({ styles: {} });
    window.oneScoreParts = (m) => {
      const pub = Math.max(1, Math.min(93, Math.round(cascadeScore(m))));
      return { value: pub + adj, public: pub, adj, parts: [] };
    };
    oamFilmHandTouched = () => false;
    oamMoodsForFilm = () => [];
    const films = MOVIES.filter(m => cardHTML(m).length && cascadeScore(m) >= 1).slice(0, 80);
    document.getElementById("groups")?.remove();
    const host = document.createElement("div");
    host.id = "groups";
    document.body.prepend(host);
    for (let n = document.querySelector(".splashscroll"); n && n !== document.body; n = n.parentElement)
      if (getComputedStyle(n).position === "fixed") { n.style.setProperty("display", "none", "important"); break; }
    const out = { cards: 0, overlaps: [], closedH: [], openH: [] };
    for (const m of films) {
      host.innerHTML = cardHTML(m);
      const card = host.querySelector(".card");
      const box = card.querySelector(".qone");
      if (!box || !card.querySelector(".synopsis")) continue;
      out.closedH.push(Math.round(card.getBoundingClientRect().height * 10) / 10);
      card.classList.add("expanded");
      const syn = card.querySelector(".synopsis");
      out.openH.push(Math.round(card.getBoundingClientRect().height * 10) / 10);
      out.cards++;
      const rg = document.createRange();
      rg.selectNodeContents(syn);
      const lines = [...rg.getClientRects()].filter(r => r.width > 0 && r.height > 0);
      for (const sel of [".qghost", ".qpub"]) {
        const el = card.querySelector(sel);
        if (!el) continue;
        const b = el.getBoundingClientRect();
        for (const l of lines) {
          const ox = Math.min(l.right, b.right) - Math.max(l.left, b.left);
          const oy = Math.min(l.bottom, b.bottom) - Math.max(l.top, b.top);
          if (ox > 0.5 && oy > 0.5) out.overlaps.push(`${m.title || m.tmdb_id} ${sel} ${ox.toFixed(1)}x${oy.toFixed(1)}`);
        }
      }
    }
    return out;
  }, [adj, withoutFix]);
}

for (const [w, h] of SIZES) {
  test(`CAS-2270 AC1: no synopsis line under the score box or outline at ${w}x${h}, score moved +6, -6 and 0`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await gotoFresh(page);
    let total = 0;
    for (const adj of [6, -6, 0]) {
      const r = await measure(page, adj);
      total += r.cards;
      expect(r.overlaps, `synopsis under the score box (adjustment ${adj})`).toEqual([]);
    }
    expect(total, "open cards drawn").toBeGreaterThanOrEqual(60);
  });

  test(`CAS-2270 AC2: no-adjustment and closed cards keep their height at ${w}x${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await gotoFresh(page);
    await measure(page, 0, true);   // a first pass lets fonts and layout settle so the two passes below compare like with like
    for (const adj of [0, 6, -6]) {
      const before = await measure(page, adj, true);
      const after = await measure(page, adj, false);
      expect(after.cards, "cards drawn").toBeGreaterThanOrEqual(20);
      expect(after.closedH, `closed cards (adjustment ${adj})`).toEqual(before.closedH);
      for (let i = 0; i < after.openH.length; i++) {
        const grew = after.openH[i] - before.openH[i];
        if (adj === 0) expect(grew, "open card with no adjustment").toBe(0);
        else expect(grew, `open card growth (adjustment ${adj})`).toBeLessThanOrEqual(10);
      }
    }
  });
}
