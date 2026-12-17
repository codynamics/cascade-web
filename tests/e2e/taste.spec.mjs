// CAS-1551: browser tests for the Taste screen (the one-agent app's #agentsScreen). Guest device with a real
// one-agent account (helpers.guestOnboarded) — Taste is client-side, and a guest's account is localStorage, so
// "survives reload" is a real page reload. Runs in e2e-full only (not the push gate).
import { test, expect } from "@playwright/test";
import { guestOnboarded, settleListing } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function openTaste(page){
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator("#oaList .oarow").first()).toBeVisible();
}

const firstOnRow = page => page.locator("#oaList .oarow:not(.off)").first();

test("CAS-1551 taste: a fresh account has no activity line and no suggestions card (CAS-2175, CAS-2243)", async ({ page }) => {
  await guestOnboarded(page);
  await openTaste(page);
  await expect(page.locator(".tkrec")).toHaveCount(0);
  await expect(page.locator("#scoreAdjustBox .sabsug")).toHaveCount(0);
});

test("CAS-1594 taste: tapping a score-adjustment step saves that value and saves that value", async ({ page }) => {
  await guestOnboarded(page);
  await openTaste(page);
  const row = firstOnRow(page);
  const style = await row.getAttribute("data-style");
  await expect(row.locator(".tkdrag, .oarange, .oarowtick")).toHaveCount(0);
  await row.locator(".oarowleft").click();
  // CAS-2125: CAS-2104 lists only rated or hand-set sub-genre rows; a fresh account has none, so the steps sit
  // behind "Show the others".
  const showAll = row.locator(".oacshowall");
  if(await showAll.count()) await showAll.click();
  const step = row.locator('.oacstep[data-step="-10"]').first();
  await expect(step).toBeVisible();
  const key = await step.getAttribute("data-key");
  await step.click();
  const read = () => page.evaluate(k => oneAgentCriteria().combo[k], key);
  await expect.poll(read).toBe(-10);
  await expect(page.locator(`#oaList .oarow[data-style="${style}"] .oacstep.on[data-key="${key}"]`)).toHaveAttribute("data-step", "-10");

  // CAS-1679: the reload half moved to the integrity suite (S15, signed in): a guest device keeps no agent of its
  // own, so a guest reload boots with cascades.length 0 and hung here (same cause as CAS-1680).
  // CAS-1768: .oarowleft TOGGLES the row (oaToggleStyle), and saving a step leaves it open, so a second tap closed
  // it and the Never step was never in the DOM. Open the row only if it is not already open.
  const never = page.locator(`#oaList .oarow[data-style="${style}"] .oacstep[data-key="${key}"][data-step="never"]`);
  if(!(await never.isVisible())) await page.locator(`#oaList .oarow[data-style="${style}"] .oarowleft`).click();
  await never.click();
  await expect.poll(read).toBe("never");
});

test("CAS-1551 taste: a genre's alert can be turned off and on, and each state saves", async ({ page }) => {
  await guestOnboarded(page);
  await openTaste(page);
  const style = await firstOnRow(page).getAttribute("data-style");
  const rowOf = () => page.locator(`#oaList .oarow[data-style="${style}"]`);
  const alertOn = () => page.evaluate(s => !!oneAgentCriteria().styles[s].al.cinema, style);
  const dots = () => page.evaluate(s => {
    const al = oneAgentCriteria().styles[s].al || {};
    // CAS-2104: a bell badge in the header whenever any window is on (the per-window dots are gone).
    return { expected: ["cinema", "rent", "stream"].some(k => al[k]) ? 1 : 0,
             drawn: [...document.querySelectorAll("#oaList .oarow")].filter(r => r.dataset.style === s)
               .reduce((n, r) => n + r.querySelectorAll(".oarowhead .oabell").length, 0) };
  }, style);
  const chip = () => rowOf().locator(".oachip", { hasText: "Cinema" });
  const openRow = async () => { await rowOf().locator(".oarowleft").click(); await expect(chip()).toBeVisible(); };

  // CAS-1680: a guest device keeps no agents of its own (loadCascades() is a placeholder returning [], the agent
  // lives on the account store since CAS-1109/CAS-1222), so a guest reload boots with no agent and the old
  // "survives reload" step waited on cascades.length > 0 forever. "Each state saves" is asserted at the save
  // chokepoint instead: every toggle must call saveCascades() with the new alert state already in place.
  await page.evaluate(s => {
    window.__tasteSaves = [];
    const orig = saveCascades;
    saveCascades = function(){ window.__tasteSaves.push(!!oneAgentCriteria().styles[s].al.cinema); return orig.apply(this, arguments); };
  }, style);
  const saves = () => page.evaluate(() => window.__tasteSaves.slice());

  await openRow();
  if(!(await alertOn())) await chip().click();          // start from ON so "off then on" is what is tested
  expect(await alertOn()).toBe(true);
  await page.evaluate(() => { window.__tasteSaves.length = 0; });

  await chip().click();                                  // off
  await expect.poll(alertOn).toBe(false);
  await expect(chip()).toHaveAttribute("aria-pressed", "false");
  expect(await saves()).toEqual([false]);

  await chip().click();                                  // on again
  await expect.poll(alertOn).toBe(true);
  await expect(chip()).toHaveAttribute("aria-pressed", "true");
  const d = await dots();
  expect(d.drawn).toBe(d.expected);
  expect(await saves()).toEqual([false, true]);
});

/** Two (or more, until the engine learns a non-zero adjustment) disliked verdicts on one main|sub-genre combo of real
 * catalogue films, plus three wowed on a different main genre so the account has a baseline to differ from.
 * Returns the seeded combo, a probe film (same combo, no verdict) and its score before anything was seeded. */
async function seedVerdicts(page){
  return page.evaluate(() => {
    // CAS-2126: onboarding leaves the list on Action alone, so switch every genre on explicitly in every own list before seeding.
    oaOwnLists().forEach(m => { m.styles = [...ALL_GENRES]; });   // CAS-2149: a list counts only genres it explicitly picks
    saveCascades();
    invalidateComputeCaches();
    const byCombo = {};
    MOVIES.forEach(m => { mainOtherCombos(m).keys.forEach(k => { (byCombo[k.key] = byCombo[k.key] || []).push(m); }); });
    const free = list => list.filter(m => !opinionOf(m.tmdb_id) && cascadeScore(m) >= 0);
    const ranked = Object.entries(byCombo).map(([k, l]) => [k, free(l)]).filter(([, l]) => l.length >= 12)
      .sort((a, b) => b[1].length - a[1].length);
    const [key, films] = ranked[0];
    const main = key.split("|")[0];
    const other = ranked.find(([k]) => k.split("|")[0] !== main);
    const c = oneAgentCriteria();
    const probe = films[films.length - 1];
    const scoreBefore = oneScore(probe, c);
    const mark = (m, set) => { watched.add(m.tmdb_id); set.add(m.tmdb_id); };
    other[1].slice(0, 3).forEach(m => mark(m, wowed));
    let used = 0;
    films.slice(0, 2).forEach(m => { mark(m, disliked); used++; });
    invalidateComputeCaches();
    // Two verdicts is the floor; add more only until the learned adjustment for the combo is non-zero (CAS-2243: it applies by itself).
    while(oneComboAdj(key) === 0 && used < 8){ mark(films[used], disliked); used++; invalidateComputeCaches(); }
    return { key, main, probeId: probe.tmdb_id, scoreBefore, verdicts: used };
  });
}

const scoreOf = (page, id) => page.evaluate(i => oneScore(MOVIES.find(m => m.tmdb_id === i), oneAgentCriteria()), id);
test("CAS-2243 taste: a learned adjustment applies by itself; a step you set holds and Auto hands it back", async ({ page }) => {
  await guestOnboarded(page);
  const seed = await seedVerdicts(page);
  // CAS-2243: no Apply — verdicts move the score on their own, and nothing is stored as the member's own.
  expect(await page.evaluate(key => oneComboAdj(key), seed.key)).not.toBe(0);
  expect(await scoreOf(page, seed.probeId)).not.toBe(seed.scoreBefore);
  expect(await page.evaluate(key => (oneAgentCriteria().combo || {})[key], seed.key)).toBeUndefined();
  const learnedScore = await scoreOf(page, seed.probeId);

  await openTaste(page);
  await expect(page.locator(".tkrec")).toHaveCount(0);   // CAS-2175: no summary card, no Apply all
  await page.locator(`#oaList .oarow[data-style="${seed.main}"] .oarowleft`).click();
  await expect(page.locator(`#oaAdjustSection .oaprop, #oaAdjustSection .oasugtag`)).toHaveCount(0);
  const rowSel = `#oaAdjustSection .oacrow[data-key="${seed.key}"]`;
  await expect(page.locator(`${rowSel} .oacstep.on:not(.set)`)).toHaveCount(1);   // the learned step, not marked as set by you
  await expect(page.locator(`${rowSel} .oasetchip`)).toHaveCount(0);

  // The member sets the opposite step: it is theirs, with the "Set by you · Auto" chip.
  const opp = (await page.evaluate(key => oneComboAdj(key), seed.key)) > 0 ? -10 : 10;
  await page.locator(`${rowSel} .oacstep[data-step="${opp}"]`).click();
  expect(await page.evaluate(key => oneAgentCriteria().combo[key], seed.key)).toBe(opp);
  await expect(page.locator(`${rowSel} .oacstep.on.set[data-step="${opp}"]`)).toHaveCount(1);
  await expect(page.locator(`${rowSel} .oasetchip`)).toHaveText("Set by you · Auto ↺");

  // Auto hands it back to Cascade: the stored value goes and the learned score returns.
  await page.locator(`${rowSel} .oasetchip`).click();
  expect(await page.evaluate(key => key in (oneAgentCriteria().combo || {}), seed.key)).toBe(false);
  await expect(page.locator(`${rowSel} .oasetchip`)).toHaveCount(0);
  expect(await scoreOf(page, seed.probeId)).toBe(learnedScore);
});
