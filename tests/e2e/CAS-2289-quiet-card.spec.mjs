// CAS-2289: no dashed ghost box under the score; the provenance (r-prov) and Gem (r-gem) lines are quiet grey, one line tall.
// Uses the page's real CSS and builders on a probe card.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-2289: quiet provenance and Gem lines, no ghost box", async ({ page }) => {
  await guestOnboarded(page);
  const out = await page.evaluate(() => {
    const m = MOVIES.find(x => cascadeScore(x) >= 0) || MOVIES[0];
    const up = oneScoreBoxHTML({ ...m }) + "";
    const host = document.createElement("div");
    host.className = "card";
    host.innerHTML = `<div class="ctop hasmatch"><div class="mrow r-scores">
      <div class="mrow r-prov up"><b>▲6</b> Western · Drama · public score 82</div>
      <div class="mrow r-gem"><span class="gemtag"><i>◆</i> Gem · few have seen it</span></div></div></div>`;
    document.body.appendChild(host);
    const prov = host.querySelector(".r-prov"), gem = host.querySelector(".r-gem"), tag = host.querySelector(".gemtag");
    const cs = getComputedStyle(prov), gs = getComputedStyle(tag);
    const res = {
      ghostInBuilder: up.includes("qghost"),
      ghostInDom: !!document.querySelector(".qghost"),
      provColor: cs.color, provWeight: Number(cs.fontWeight), provH: prov.getBoundingClientRect().height,
      gemText: gem.textContent.replace(/\s+/g, " ").trim(),
      gemBorder: gs.borderTopWidth, gemBg: gs.backgroundColor, gemH: gem.getBoundingClientRect().height,
      arrowColor: getComputedStyle(prov.querySelector("b")).color,
      diamond: getComputedStyle(tag.querySelector("i")).color,
    };
    host.remove();
    return res;
  });
  expect(out.ghostInBuilder).toBe(false);
  expect(out.ghostInDom).toBe(false);
  expect(out.provColor).toBe("rgb(154, 152, 184)");
  expect(out.provWeight).toBeLessThanOrEqual(500);
  expect(out.arrowColor).toBe("rgb(122, 240, 220)");
  expect(out.gemText).toBe("◆ Gem · few have seen it");
  expect(out.gemBorder).toBe("0px");
  expect(out.gemBg).toBe("rgba(0, 0, 0, 0)");
  expect(out.diamond).toBe("rgb(94, 234, 212)");
  expect(out.provH).toBeLessThanOrEqual(20);
  expect(out.gemH).toBeLessThanOrEqual(20);
});
