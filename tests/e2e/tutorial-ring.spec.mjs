// CAS-1943: tutorial ring ALIGNMENT and COPY checks at phone size (WebKit iPhone 13, 390x844).
//
// tutorial-geometry.spec.mjs (CAS-1582) checks the ring against the target with a 4px tolerance on each edge and
// tutorials.spec.mjs checks a step's target exists. Two defects still reached a phone unseen: a ring left ~20-25pt
// off its target after a late scroll (CAS-1941), and Taste tutorial copy describing controls that no longer exist
// (CAS-1942). This spec closes both:
//   - for every step of every tour, once it settles, the centre of the ring (#tutHole, or the union of the
//     #tutMarks rings on a multi-target step) is within 2px of the centre of the union of the step's target rects;
//   - every control the step's text names in <b>...</b> is visible on screen at that step.
// Each tour runs three ways: (plain) as a member walks it; (late-scroll) after the page is scrolled mid-step and
// the scroll has ended; (safe-area) with 47px of top inset. env(safe-area-inset-top) cannot be set in a headless
// browser, so the inset is simulated the way the app consumes it: top padding on <body>, which moves every
// in-flow target down by 47px and leaves the position:fixed ring to follow.
//
// KEEP CURRENT: a ticket that adds, removes or changes a tour step updates tutorial-geometry.spec.mjs (CC_AUTONOMY
// "Test upkeep"); a changed <b> control name is picked up here automatically.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });
test.setTimeout(240_000);

const TOUR_KEYS = ["watch", "moods", "alerts", "database", "agent", "invite"];
const CENTRE_TOL = 2;      // px: ring centre vs target-union centre
const INSET = 47;          // px: simulated top safe-area inset (iPhone with Dynamic Island)

async function fakeSignedIn(page){
  await page.evaluate(() => {
    const a = window.CascadeAuth;
    a.enabled = true; a.status = "signed-in";
    a.user = { id: "cas1943-user", email: "cas1943@example.com", created_at: new Date(Date.now() - 10 * 86_400_000).toISOString() };
    tutSeenMap = {}; tutVisitShown = false;
    render();
  });
}

// Same seeding as tutorial-geometry.spec.mjs: the made lists a member with a service and a favourite director gets.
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

async function startFromMenu(page, key){
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Tutorials" }).click();
  await expect(page.locator("#tutorialsScreen")).toHaveClass(/open/);
  await page.locator(`#tutorialsScreen .tutrow[onclick*="'${key}'"]`).click();
  await expect(page.locator("#tutScrim")).toHaveClass(/open/);
}

// Ring centre, target-union centre and the step's bold control names, read in one synchronous pass.
function measure(page){
  return page.evaluate(() => {
    const R = el => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
    const union = bs => {
      const x0 = Math.min(...bs.map(b => b.x)), y0 = Math.min(...bs.map(b => b.y));
      const x1 = Math.max(...bs.map(b => b.x + b.w)), y1 = Math.max(...bs.map(b => b.y + b.h));
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    };
    const step = tutSteps[tutIdx] || {};
    const els = (tutCurrent && tutCurrent.els) || [];
    const live = els.filter(e => !tutShut.has(e)).map(R).filter(b => b.w > 0 && b.h > 0);
    const hole = document.getElementById("tutHole");
    const rings = [];
    if(hole && !hole.classList.contains("none") && !hole.classList.contains("multi")) rings.push(R(hole));
    document.querySelectorAll("#tutMarks .tutring:not(.shut)").forEach(e => rings.push(R(e)));
    const c = b => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
    const html = document.getElementById("tutText").innerHTML;
    const bolds = [...document.getElementById("tutText").querySelectorAll("b")].map(b => b.textContent.trim()).filter(Boolean);
    return {
      centred: !!step.center || !live.length,
      sel: (step.sel || []).join(" | "),
      text: document.getElementById("tutText").textContent.trim().slice(0, 50),
      cardOpacity: Number(getComputedStyle(document.getElementById("tutCard")).opacity),
      ringCentre: rings.length ? c(union(rings)) : null,
      ringBox: rings.length ? union(rings) : null,
      vw: document.documentElement.clientWidth,
      targetCentre: live.length ? c(union(live)) : null,
      ringCount: rings.length, html, bolds,
    };
  });
}

// True when `label` is the text of something on screen outside the tutorial's own overlay and card.
function visibleOnScreen(page, label){
  return page.evaluate(label => {
    const norm = s => s.replace(/\s+/g, " ").trim().toLowerCase();
    const want = norm(label);
    const skip = el => el.closest("#tutScrim, #tutCard, #tutMarks, #tutHole, #tutArrow");
    const showing = el => {
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth
        && cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0;
    };
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for(let n = w.nextNode(); n; n = w.nextNode()){
      const el = n.parentElement;
      if(!el || skip(el) || !norm(n.textContent).includes(want)) continue;
      let ok = showing(el);
      for(let p = el.parentElement; ok && p && p !== document.body; p = p.parentElement) if(getComputedStyle(p).display === "none" || getComputedStyle(p).visibility === "hidden") ok = false;
      if(ok) return true;
    }
    // Controls drawn with no text node of their own (icon buttons) carry their name in an attribute.
    for(const el of document.querySelectorAll("[aria-label],[title]")){
      if(skip(el)) continue;
      if((norm(el.getAttribute("aria-label") || "").includes(want) || norm(el.getAttribute("title") || "").includes(want)) && showing(el)) return true;
    }
    return false;
  }, label);
}

// Wait for the step to settle: bubble shown, then two samples 120ms apart agreeing on the ring and the target.
async function settle(page, who){
  await expect.poll(async () => (await measure(page)).cardOpacity, { message: `${who}: bubble shows` }).toBeGreaterThan(0.99);
  const key = m => JSON.stringify([m.ringCentre, m.targetCentre]);
  let a = await measure(page);
  for(let t = 0; t < 33; t++){
    await page.waitForTimeout(120);
    const b = await measure(page);
    const same = key(a) === key(b);
    a = b;
    if(same) break;
  }
  await page.waitForTimeout(300);
}

// Scroll the page mid-step, then wait for the scroll to end (scrollend where WebKit has it, else a quiet period).
async function lateScroll(page){
  await page.evaluate(() => new Promise(res => {
    let done = false;
    const fin = () => { if(!done){ done = true; res(); } };
    window.addEventListener("scrollend", fin, { once: true });
    const y0 = scrollY;
    window.scrollBy(0, 28);
    if(scrollY === y0) return fin();         // a page that cannot scroll has nothing to wait for
    setTimeout(fin, 700);
  }));
  await page.waitForTimeout(450);            // past the app's 150ms trailing re-measure
}

// Bold names that are NOT a control expected on screen at their step. Each is exact (tour:name) and says why;
// anything else the text bolds must be visible. Never widen this to hide a removed control.
const NOT_A_SCREEN_CONTROL = {
  "watch:Partner": "an example list name in a worked example; a member may have no list of that name",
  "watch:Tutorials": "the closing step points at the Menu button; the Tutorials row is inside the closed menu",
  "moods:♥": "the favourite heart is drawn as an icon with no text of its own",
  "alerts:Week": "a Period option; the options sit in the picker's closed listbox, only the current one (Today) shows (CAS-2027)",
  "alerts:2 weeks": "a Period option inside the picker's closed listbox (CAS-2027)",
  "alerts:Month": "a Period option inside the picker's closed listbox (CAS-2027)",
  "agent:Auto": "the \"Set by you · Auto ↺\" chip only exists on a step row the member has set themselves; a fresh tour account has none (CAS-2261)",
  "database:Add to a list": "only offered on a result that is missing from a list (CAS-1744 covers the conditional button; CAS-2292 names it)",
  "database:Open Languages": "only offered on a result hidden by a language that is off (CAS-2280; CAS-2292 names it)",
};

const MODES = [
  { id: "plain", title: "ring centred on its target" },
  { id: "late-scroll", title: "ring still centred after the page is scrolled mid-step" },
  { id: "safe-area", title: `ring centred with a ${INSET}px top safe-area inset` },
  // CAS-2377: shows_enabled on, the Movies / Shows buttons draw and step 4 names them; they must be on screen.
  { id: "shows-on", title: "shows_enabled on: the Movies and Shows buttons the copy names are on screen", only: ["watch"] },
];

// One stand-in show, so the flag turns on without loading the show catalogue (same stand-in as CAS-2368's spec).
const SHOW = { id: "tv:1", media: "show", tmdb_id: 1, title: "Alpha", year: "2024", first_air_date: "2022-03-01",
  latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted", number_of_seasons: 2,
  genres: ["Drama"], age_rating: "MA 15+", creators: [], cast: [], offers: [{ service: "Netflix", type: "sub", price: null }],
  score: 80, trailers: [], status: ["included_streaming"] };

for(const key of TOUR_KEYS){
  for(const mode of MODES){
    if(mode.only && !mode.only.includes(key)) continue;
    test(`CAS-1943 tutorial ${key} (${mode.id}): ${mode.title}; every <b> control is on screen`, async ({ page }) => {
      if(mode.id === "shows-on"){
        await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 1 } }));
        await page.route(/shows\.test\.json/, r => r.fulfill({ json: [SHOW] }));
      }
      await guestOnboarded(page);
      if(mode.id === "shows-on"){
        await page.evaluate(() => applyShowsFlag(true));
        await page.waitForFunction(() => SHOWS_ENABLED === true && SHOWS.length > 0, null, { timeout: 30_000 });
      }
      await seedSetupAnswers(page);
      if(key === "invite") await fakeSignedIn(page);
      if(mode.id === "safe-area"){
        await page.addStyleTag({ content: `body{padding-top:${INSET}px !important}` });
        await page.evaluate(() => window.dispatchEvent(new Event("resize")));
      }
      await startFromMenu(page, key);

      const total = await page.evaluate(() => tutSteps.length);
      const faults = [];
      for(let i = 0; i < total; i++){
        const who = `${key}/${mode.id} step ${i + 1}/${total}`;
        const idx = await page.evaluate(() => tutIdx);
        if(idx !== i){ faults.push(`${who}: skipped silently (tutIdx is ${idx})`); break; }
        await settle(page, who);
        if(mode.id === "late-scroll"){ await lateScroll(page); await settle(page, who); }
        const m = await measure(page);
        const lbl = `${who} ("${m.text}")`;

        if(!m.centred){
          if(!m.ringCentre) faults.push(`${lbl}: no ring drawn for ${m.sel}`);
          else {
            const dx = m.ringCentre.x - m.targetCentre.x, dy = m.ringCentre.y - m.targetCentre.y;
            if(Math.abs(dx) > CENTRE_TOL || Math.abs(dy) > CENTRE_TOL)
              faults.push(`${lbl}: ring centre is off its target by (${dx.toFixed(1)}, ${dy.toFixed(1)}) px, over ${CENTRE_TOL}px; ring ${JSON.stringify(m.ringCentre)} target ${JSON.stringify(m.targetCentre)} of ${m.sel}`);
          }
        }
        // CAS-2257: on the Alerts tour the ring (step 2 wraps the Alert menu) must sit fully on screen.
        if(key === "alerts" && m.ringBox && (m.ringBox.x < -1 || m.ringBox.x + m.ringBox.w > m.vw + 1))
          faults.push(`${lbl}: ring runs off the screen: ${Math.round(m.ringBox.x)} to ${Math.round(m.ringBox.x + m.ringBox.w)} of ${m.vw}px`);
        // Copy: a control the text names in bold must be on screen right now.
        for(const label of m.bolds){
          if(NOT_A_SCREEN_CONTROL[`${key}:${label}`]) continue;
          if(!(await visibleOnScreen(page, label))) faults.push(`${lbl}: text names "${label}" in bold but nothing with that name is visible on screen`);
        }
        if(i < total - 1){
          await page.locator("#tutNextBtn").click();
          await expect.poll(() => page.evaluate(() => tutIdx), { message: `${who}: Next moved on` }).not.toBe(i);
        }
      }
      expect(faults, faults.join("\n")).toEqual([]);
    });
  }
}
