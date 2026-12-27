// CAS-2348: on an open one-agent Watch card at 390px whose score moved up (▲N) or down (▼N), the score number and the
// marker are not covered by another element: the element drawn on top at the centre of each one is the score box itself,
// and no element that paints a box (background or border) other than the score box overlaps either of them.
import { test, expect } from "@playwright/test";
import { gotoFresh } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

for (const [name, adj, mark] of [["up", 6, "▲6"], ["down", -6, "▼6"]]) {
  test(`CAS-2348: score moved ${name} on the open Watch card, number and marker are not covered`, async ({ page }) => {
    await gotoFresh(page);
    const r = await page.evaluate(([adj]) => {
      window.CascadePersistence = Object.assign(window.CascadePersistence || {}, { accountActive: () => true });
      oneAgentCriteria = () => ({ styles: {} });
      window.oneScoreParts = (m) => {
        const pub = Math.max(5, Math.min(90, Math.round(cascadeScore(m))));
        return { value: pub + adj, public: pub, adj, parts: [] };
      };
      oamFilmHandTouched = () => false;
      oamMoodsForFilm = () => [];
      const m = MOVIES.find(x => cardHTML(x).length && cascadeScore(x) >= 5);
      document.getElementById("groups")?.remove();
      const host = document.createElement("div");
      host.id = "groups";
      document.body.prepend(host);
      for (let n = document.querySelector(".splashscroll"); n && n !== document.body; n = n.parentElement)
        if (getComputedStyle(n).position === "fixed") { n.style.setProperty("display", "none", "important"); break; }
      host.innerHTML = cardHTML(m);
      const card = host.querySelector(".card");
      card.classList.add("expanded");
      card.scrollIntoView();
      const box = card.querySelector(".qone");
      const out = { hasBox: !!box, hasGhost: !!card.querySelector(".qghost"), items: [] };
      if (!box) return out;
      for (const sel of [".qpub b", ".qpub small"]) {
        const el = box.querySelector(sel);
        const rect = el.getBoundingClientRect();
        const text = el.textContent;
        // every corner-inset point and the centre must hit the score box (the text or its own box), not another element
        const pts = [[.5, .5], [.2, .5], [.8, .5]].map(([fx, fy]) => [rect.left + rect.width * fx, rect.top + rect.height * fy]);
        const hits = pts.map(([x, y]) => { const t = document.elementFromPoint(x, y); return t && box.querySelector(".qpub").contains(t) ? "qpub" : (t ? t.tagName.toLowerCase() + "." + t.className : "none"); });
        // and nothing but the score box paints a box (background or border) over the text rectangle
        const overl = [...card.querySelectorAll("*")].filter(e => {
          if (e === el || e.contains(el) || el.contains(e) || e.closest(".qpub")) return false;
          const cs = getComputedStyle(e);
          const paints = (cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent") || ["Top", "Right", "Bottom", "Left"].some(s => parseFloat(cs["border" + s + "Width"]) > 0 && cs["border" + s + "Style"] !== "none");
          if (!paints) return false;
          const b = e.getBoundingClientRect();
          return Math.min(b.right, rect.right) - Math.max(b.left, rect.left) > 2 && Math.min(b.bottom, rect.bottom) - Math.max(b.top, rect.top) > 2;
        }).map(e => e.tagName.toLowerCase() + "." + e.className);
        out.items.push({ text, hits, overl });
      }
      return out;
    }, [adj]);
    expect(r.hasBox, "score box drawn").toBe(true);
    expect(r.hasGhost, "dashed outline drawn").toBe(true);
    expect(r.items.length).toBe(2);
    expect(r.items[1].text).toBe(mark);
    for (const it of r.items) {
      expect(it.hits, `top element over "${it.text}"`).toEqual(["qpub", "qpub", "qpub"]);
      expect(it.overl, `boxes painted over "${it.text}"`).toEqual([]);
    }
  });
}
