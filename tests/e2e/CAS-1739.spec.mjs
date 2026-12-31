// CAS-1739: Watch tutorial rings sit over visible targets and no stale ring is left behind.
// Walks every Watch step at 390x844 and at desktop width. Each step: every target and trail element that is
// ringed lies inside the app column and inside its scrolling strip's visible area, and the only highlight
// boxes on screen (.tutring, .tuttrail, the hole) belong to the current step's targets / trail.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

async function seedSetupAnswers(page){
  await page.evaluate(() => {
    const svc = PRIMARY_SUB_SERVICES[0], ages = (watchMoods[0] && watchMoods[0].ages) || [];
    prefs.sub.add(svc);
    watchMoods = [...watchMoods,
      { ...oamMoodDefaultFields(), id: "topsvc", name: oafSvcTagName(svc).slice(0, 24), svc, show: "40", ages, watched: true },
      { ...oamMoodDefaultFields(), id: "fav-person", name: "Christopher Nolan", people: "Christopher Nolan", show: "all", ages, watched: true }];
    render();
  });
}

const SIZES = [["390x844", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]];

for(const [name, vp] of SIZES){
  test(`CAS-1739 watch tutorial rings are on visible targets, none stale (${name})`, async ({ page }) => {
    // CAS-2431: the walk is ~4.5s a step (bubble fade + 700ms settle) over every Watch step, so the desktop run
    // sat at the 90s default and timed out mid-walk on CI (both attempts, step ~19) with no ring fault. Triple
    // the budget; no assertion, tolerance or wait below is changed.
    test.slow();
    await page.setViewportSize(vp);
    await guestOnboarded(page);
    await seedSetupAnswers(page);
    await page.locator("#navMenuBtn").click();
    await page.locator("#navMenu .navitem", { hasText: "Tutorials" }).click();
    await page.locator(`#tutorialsScreen .tutrow[onclick*="'watch'"]`).click();
    await expect(page.locator("#tutScrim")).toHaveClass(/open/);
    const total = await page.evaluate(() => tutSteps.length);
    const faults = [];
    for(let i = 0; i < total; i++){
      await expect.poll(() => page.evaluate(() => Number(getComputedStyle(document.getElementById("tutCard")).opacity)), { message: `step ${i + 1} bubble shows` }).toBeGreaterThan(0.99);
      await page.waitForTimeout(700);
      const r = await page.evaluate(() => {
        const col = (document.querySelector(".app") || document.querySelector("#app") || document.body).getBoundingClientRect();
        const colL = Math.max(0, col.left) - 1, colR = Math.min(innerWidth, col.right) + 1;
        const step = tutSteps[tutIdx] || {};
        const cur = tutCurrent || { els: [], trail: [] };
        const out = [];
        const lit = [...cur.els, ...cur.trail];
        const boxes = [];
        const rect = e => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
        document.querySelectorAll("#tutMarks .tutring:not(.shut), #tutMarks .tuttrail").forEach(e => boxes.push(["ring", rect(e)]));
        const hole = document.getElementById("tutHole");
        if(!step.center && !hole.classList.contains("none")) boxes.push(["hole", rect(hole)]);
        const pad = 7;   // ring = target + its padding (<= 6) + tolerance
        boxes.forEach(([k, b]) => {
          if(b.w <= 0) return;
          if(b.l < colL - pad || b.r > colR + pad) out.push(`${k} outside the app column ${JSON.stringify(b)} col ${colL}-${colR}`);
          // every highlight box must sit over one of the current step's lit elements (nothing stale)
          const match = lit.filter(e => { const t = rect(e); return Math.abs(t.l - b.l) <= pad + 1 && Math.abs(t.r - b.r) <= pad + 1; });
          const over = match.length || (k === "hole" && lit.some(e => { const t = rect(e); return b.l <= t.l + 1 && b.r >= t.r - 1 && b.t <= t.t + 1 && b.b >= t.b - 1; }));
          // ...and that element is visible inside its scrolling strip (not clipped past the strip's edge)
          if(match.length && !match.some(e => e === tourCardEl || tutIsVisible(e))) out.push(`${k} sits over a target clipped out of its strip ${JSON.stringify(b)}`);
          if(!over) out.push(`${k} is over none of this step's targets/trail ${JSON.stringify(b)}`);
        });
        // CAS-2153/2155: no list-row trail ring (.inrow; the film-card ring is full width by design) or lit box may extend past the visible part of the list (mood) row
        const mrow = document.querySelector(".moodrow");
        if(mrow){
          const pr = mrow.getBoundingClientRect();
          document.querySelectorAll("#tutMarks .tuttrail.inrow").forEach(e => {
            const b = rect(e);
            if(b.w > 0 && (b.l < pr.left - 7 || b.r > pr.right + 7)) out.push(`trail ring ${Math.round(b.l)}-${Math.round(b.r)} runs past the list row ${Math.round(pr.left)}-${Math.round(pr.right)}`);
          });
        }
        // every ringed element is visible in its scrolling strip
        const ringed = cur.els.filter(tutIsVisible).length;
        if(!step.center && cur.els.length && !ringed) out.push("no target of this step is visible");
        return { out, text: document.getElementById("tutText").textContent.trim().slice(0, 40) };
      });
      r.out.forEach(m => faults.push(`step ${i + 1} ("${r.text}"): ${m}`));
      if(i < total - 1){
        await page.locator("#tutNextBtn").click();
        await expect.poll(() => page.evaluate(() => tutIdx), { message: `step ${i + 1} Next moved on` }).not.toBe(i);
      }
    }
    expect(faults, faults.join("\n")).toEqual([]);
  });
}
