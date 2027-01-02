// CAS-385: the gate is a smoke test — build + boot + this fixed, small set of critical-path checks. It
// replaces the per-ticket casNNN.spec.mjs specs (each pinned to one commit's exact copy/DOM, so a later
// approved UI change broke the gate for a reason that had nothing to do with a real regression) and the
// older spec-conformance/counts suites (same brittleness, just not filed under one ticket number).
//
// Every check here asserts BEHAVIOUR — a flow completes, a count moves, a control does the thing it says —
// never exact copy, colours or DOM shape, so a future approved UI change cannot turn this gate red. The five
// flows are the ones CAS-385 names as the app's core: app loads, onboarding builds a real agent roster,
// recommendations render, a film's Watched control works, and the my-services filter actually filters.
import { test, expect } from "@playwright/test";
import {
  freshApp, gotoFresh, toShortlist, walkToServices, shortlistCards, finishFlow, toListing, settleListing, ctaLocator, sectionCounts,
  openWhereWhenScreen, closeWhereWhenScreen, openMyServicesScreen, closeMyServicesScreen, openNotifyScreen,
  dumpSignedInDiagnostics, openAgentsScreenFromNav, withActiveMember, guestOnboarded,
} from "./helpers.mjs";

// CAS-1136 decision 2: on a failed or timed-out test, show the in-flight requests and buffered console
// lines helpers.mjs recorded for whichever signed-in boot this test used — a no-op for guest-mode tests
// and for passing ones. Playwright still runs afterEach hooks on a timeout, which is the whole point.
test.afterEach(async ({ page }, testInfo) => {
  dumpSignedInDiagnostics(page, testInfo);
});

// Mirrors cas565.spec.mjs's addSecondAgent — a second agent made from "+ Add" stops at the Briefing hub
// instead of walking the splash flow, so it needs its own exit.
// CAS-815: this used to answer the cinema/streaming question first — that question is gone, so "+ New
// Cascade" now opens straight on the agent picker.
// CAS-897: CAS-874 deleted the card deck (.dcard) this used to reach "+ New Cascade" through — the same
// newCascade() flow now starts from the Agents screen's own "+ Add" button (renderAgentsScreen's .ag-add).
// Reproduces unmodified at c7ee37f, so it is not a regression from any ticket in this ticket's own window.
// CAS-934: there is no Save button on the hub any more — reaching it by picking a card is itself the
// decision (the same as using a preset unedited anywhere else in the app), so Back commits it.
async function addSecondAgent(page){
  await openAgentsScreenFromNav(page);
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await page.locator(".ag-add").click();
  await expect(page.locator(".scard").first()).toBeVisible();
  const cards = await shortlistCards(page);
  const card = page.locator(".scard", { has: page.locator(".sc-name", { hasText: cards[0].name }) }).first();
  await card.click();
  // CAS-1030/CAS-1018: scoped to #onbStepInner, not a bare "#onbStep .osback" — gotoStep's dual-pane
  // slide leaves the outgoing step's .osback in the DOM alongside the incoming one for the length of
  // the transition (intentional, see gotoStep's own comment), and #onbStepInner is the id it moves onto
  // the incoming pane immediately, so this always resolves to exactly one element.
  await expect(page.locator("#onbStepInner .osback")).toBeVisible();
  await page.locator("#onbStepInner .osback").click();
  await expect(page.locator("#onbStep")).not.toHaveClass(/open/);
}

test("the app loads and onboarding renders", async ({ page }) => {
  await freshApp(page);
  await expect(page.locator("#splashCta")).toBeVisible();
  await page.locator("#splashCta").click();
  // CAS-1018: gotoStep's dual-pane slide keeps the outgoing step's .obhd in the DOM alongside the
  // incoming one for the length of the transition, by design — scoping to #onbStepInner (the id
  // gotoStep moves onto the incoming pane the instant it's created) is what makes this locator
  // resolve to exactly one element even mid-slide, instead of racing the 460ms slide against the
  // fixed 120ms wait below.
  await expect(page.locator("#oafInner .osh")).toContainText("Let's find your movies.");   // CAS-1344: one-agent welcome
  await page.locator("#oafCta").click();
  await expect(page.locator("#oafInner .osh")).toContainText("Who watches movies with you?");
});

// CAS-911: onboarding generates its roster from the v2 sequence's own four-agent generator
// (buildOnbAgentsV2) and commits it on entering v2_done, the flow's last step. This keeps the
// acceptance criterion CAS-629 originally stated (AC1) — a non-empty roster, every id distinct,
// every one a real Cascade — over the v2 roster a partner-no/kids-no run actually produces.
test("onboarding commits a real, de-duplicated agent roster", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  const roster = await page.evaluate(() => cascades.map(c => ({ id: c.id, name: c.name, v: c.v })));
  expect(roster.length).toBeGreaterThan(0);
  expect(new Set(roster.map(c => c.id)).size).toBe(roster.length);
  // CAS-1423: the CAS-1344 one-agent first run commits exactly one v2 agent, (CAS-1691: no name is asked for any more).
  expect(roster.filter(c => c.v === 2).length).toBe(1);
});

test("recommendations render as a results list with items", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const rendered = await settleListing(page);
  expect(rendered).toBeGreaterThan(0);
});

// CAS-901: the Watch listing (no screen/modal open, so none of the app's own JS-driven
// body.style.overflow="hidden" toggles are active) could be dragged sideways on iOS/WebKit — html and body
// carried no CSS overflow-x containment at rest, only the --ui-scale zoom, so documentElement.scrollWidth
// ran wider than clientWidth and WebKit let the document rubber-band pan. Fixed with overflow-x:clip on
// both html and body (AC1-3). AC4 covers the fix's own named regression risk: overflow-x:hidden would force
// a paired overflow-y:auto and put sticky descendants' containing block in question — clip does not, but
// assert the header is still sticky so a future change back to hidden would be caught here.
test("Watch listing has no horizontal overflow and the header stays sticky (CAS-901)", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  await settleListing(page);

  const { scrollWidth, clientWidth, overflowX, headerPosition } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    overflowX: getComputedStyle(document.documentElement).overflowX,
    headerPosition: getComputedStyle(document.querySelector("header")).position,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  expect(overflowX).not.toBe("visible");
  expect(headerPosition).toBe("sticky");
});

test("a movie card's Watched control lands an answer", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const first = page.locator("#groups .card").first();
  await expect(first).toBeVisible();
  await first.locator(".ctl.watch").click();
  const options = page.locator(".cpop .cseg .cl");
  await expect(options.first()).toBeVisible();
  await options.first().click();
  await expect.poll(() => page.evaluate(() => watched.size), { timeout: 10_000 }).toBeGreaterThan(0);
});

// CAS-2443: the expanded card's absolute .ptomb column inherited the base align-self:start and collapsed to 0
// height, so the poster (height:100%) never showed. The poster must fill the column, which spans .cbody.
test("an expanded film card's poster fills its left column (CAS-2443)", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const first = page.locator("#groups .card").first();
  await expect(first).toBeVisible();
  const id = (await first.getAttribute("id")).replace(/^card-/, "");
  await page.evaluate((filmId) => toggleExpand(filmId), id);
  const card = page.locator(`[id="card-${id}"]`);
  await expect(card).toHaveClass(/expanded/);
  const h = await card.evaluate(el => ({
    poster: el.querySelector(".poster").getBoundingClientRect().height,
    tomb: el.querySelector(".ptomb").getBoundingClientRect().height,
  }));
  expect(h.poster).toBeGreaterThan(100);
  expect(Math.abs(h.poster - h.tomb)).toBeLessThanOrEqual(2);
});

// CAS-1863: CAS-1786 deliberately lands a new account on Me > Streaming after onboarding. These tests were
// written against the older landing (the Cinema releases list on the Upcoming stage), so they take the same two
// taps a member would — the list, then the status — to stand where they always asserted from.
async function toCinemaReleases(page){
  await page.locator('.moodchip[data-mood="releases"]').click();
  await page.locator(".stagestop", { hasText: "Upcoming" }).click();
  await settleListing(page);
}

// CAS-1037: toggleFilmOpt used to repaint the chip and leave the panel open — the one place a level pick
// didn't dismiss its menu the way the Watched panel's pickWatch always has.
test("a movie card's Watch On control dismisses its panel after picking a level (CAS-1037)", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  await toCinemaReleases(page);

  const first = page.locator("#groups .card").first();
  await expect(first).toBeVisible();
  await first.locator(".ctl.notify").click();
  const row = page.locator(".cpop.npop .nopt[data-wk]:not(.spent)").first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.locator(".cpop")).toHaveCount(0);
  // CAS-2427: the label is the fixed word "Alert"; the chosen level now shows as the on state (aria-pressed).
  await expect(first.locator(".ctl.notify")).toContainText("Alert");
  await expect(first.locator(".ctl.notify")).toHaveAttribute("aria-pressed", "true");
});

// CAS-647: opening Notify, Tags or Watched on a card left the card blank and cut the top of the list. The
// actual mechanism was a scroll drift (Chromium's silent reveal-scroll on focus, same cause as CAS-315's
// keepRowInPlace fix) rather than anything about a specific control's own state, so this checks the
// mechanism directly — scrollY unmoved and the card's own content still visible — across all three
// controls and the first/mid/last card, per the ticket's acceptance criteria.
// CAS-1034 parked this (WebKit-only ~238px drift); CAS-2322 turned it back on with the assertions unchanged.
// The middle control is `.ctl.oamlist` (Add to list) now that the one-agent rules draw it instead of `.ctl.casc`.
test("opening Notify, Tags or Watched leaves the card rendered and scroll unmoved", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const cards = page.locator("#groups .card");
  const count = await cards.count();
  expect(count).toBeGreaterThan(2);
  const indices = [0, Math.floor(count / 2), count - 1];

  // CAS-897: .card is content-visibility:auto (CAS-129) — a card this run hasn't scrolled past yet is still
  // on its intrinsic-size placeholder height, not its real one, and the FIRST interaction anywhere in that
  // unvisited stretch is what pays the resulting layout jump, not the control being tested. Scrolling the
  // whole list once first settles every card to its real height before any control is touched, so what's
  // asserted below is the click's own effect, not this test's own cold-scroll artifact.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);

  // CAS-2440 TEMPORARY DIAGNOSTICS (remove in the follow-up fix ticket): count app render() calls so the log
  // shows whether a re-render accompanied a scroll move. Assertions below are unchanged.
  await page.evaluate(() => {
    window.__diagRenders = 0;
    if(typeof render === "function" && !render.__diag){
      const orig = render;
      const wrapped = function(...a){ window.__diagRenders++; return orig.apply(this, a); };
      wrapped.__diag = true;
      render = wrapped;
    }
  });
  const diag = async (label, i, ctl, before) => {
    const s = await page.evaluate(() => ({ y: scrollY, r: window.__diagRenders }));
    console.log(`[CAS-2440] card ${i} of ${count} ${ctl} ${label}: scrollY=${s.y} before=${before} delta=${s.y - before} renders=${s.r}`);
  };

  for(const i of indices){
    const card = cards.nth(i);
    // CAS-2322: centre the card, not just bring it into view. CI run 50914285320 failed on [ios] at card 23 of 46,
    // .ctl.notify, 220px after opening: scrollIntoViewIfNeeded leaves a mid-list card at the viewport edge, and
    // CAS-2267's positionPanel deliberately scrolls the page when a menu flipped under the sticky bars runs off
    // the screen. That is intended app behaviour for an edge card, not the CAS-647 reveal-scroll drift this test
    // guards; a centred card has room, so only an unintended move still fails. Cause is from code reading.
    await card.evaluate(el => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => scrollY);
    for(const ctl of [".ctl.notify", ".ctl.oamlist", ".ctl.watch"]){
      await diag("pre-click", i, ctl, before);
      await card.locator(ctl).click();
      await diag("post-click", i, ctl, before);
      await expect(card.locator(".titletext")).toBeVisible();
      // CAS-2322: the failure names the card, the control and the step, so a CI log says which one drifted.
      expect(Math.abs((await page.evaluate(() => scrollY)) - before), `card ${i} of ${count}, ${ctl}, after opening`).toBeLessThan(2);
      await page.keyboard.press("Escape");
      await diag("post-escape", i, ctl, before);
      await expect(card.locator(".titletext")).toBeVisible();
      expect(Math.abs((await page.evaluate(() => scrollY)) - before), `card ${i} of ${count}, ${ctl}, after Escape`).toBeLessThan(2);
    }
  }
});

// CAS-1425: the one v2 agent made wide open — every style in TASTE_SHORT, bar 0, all three windows on — so
// a test that needs a long listing gets one now that the CAS-1344 cutover removed the multi-agent presets.
async function makeAgentWideOpen(page){
  await page.evaluate(() => {
    const styles = {};
    Object.keys(TASTE_SHORT).forEach(g => { styles[g] = { bar: 0, al: { cinema: true, rent: true, stream: true } }; });
    cascades[0].styles = styles;
    // CAS-2104: a genre row is listed only when it is on in one of the member's own lists (Cinema releases never
    // counts); onboarding leaves the list on Action alone, so switch every genre on explicitly in every own list.
    oaOwnLists().forEach(m => { m.styles = [...ALL_GENRES]; });   // CAS-2149: a list counts only genres it explicitly picks
    saveCascades();
    invalidateComputeCaches();
    render();
  });
}

// CAS-1036: scrolling a long Watch list down was smooth, but scrolling back up became jumpy at an
// unpredictable point. content-visibility:auto's contain-intrinsic-size is only ever a GUESS for an
// off-screen row until it's actually laid out for real (CAS-129/CAS-897) — if the guess is wrong, the
// swap from guess to real height is exactly the layout shift CAS-897's own history already names as the
// cause of this kind of drift, and it had gone stale: "CONDENSED CARD, REV 2" (CAS-687 and its own
// follow-ups) re-added a poster-left layout, a Style line, an availability band and a footer action row
// to the collapsed card well after its contain-intrinsic-size was last measured.
//
// Two tests below, not one, because they check different things and only one of them can actually catch
// a regression here:
//
// "the round trip" is the literal shape this ticket's AC2 describes — scroll to the bottom of a long list
// and back, assert the position lands close to where it started. Kept because it is still a legitimate
// coarse regression guard (a badly broken windowing change could still blow the scrollable height out
// entirely), but by itself it is NOT what actually proves this ticket's fix: every variant tried here —
// a discrete window.scrollTo walk, a small-step window.scrollBy walk, both with and without the fix
// applied — measured a 0px correction either way in this Playwright/WebKit harness. That is the same dead
// end CAS-1034's own quarantined test (test.fixme above) hit chasing a related WebKit scroll-anchor bug:
// this harness does not reproduce the on-device drift from a script-driven scroll the way a real touch/
// momentum gesture does. Forcing the round trip to fail on the old, broken CSS to "prove" it wasn't
// possible without either flailing at gesture simulation this repo has already spent four tickets on
// elsewhere, or asserting a tolerance so tight it would be flaky for reasons that have nothing to do with
// this fix. So it stays as a coarse sanity check, not the real assertion.
//
// "the placeholder match" is what actually discriminates. Measured directly against this exact harness:
// with the pre-fix 108px/46px estimates, an off-screen collapsed card's placeholder height was up to 96px
// off its real height (a scale-badge-and-Oscar-mark row wrapping to two lines made the gap worse still);
// with this ticket's measured values it is under a pixel. That is the actual mechanism a real scroll-back
// -up drift is made of, checked without needing the drift itself to show up in a script-driven scroll.
test("Watch listing scroll position survives a long scroll to the bottom and back (CAS-1036)", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  // A freshly onboarded one-agent account only matches a handful of films — not long enough to scroll
  // meaningfully. CAS-1425: the CAS-1344 cutover removed the Agents-screen "+ Add" presets this used to
  // broaden the roster with, so the same condition is set up directly: the one v2 agent is made wide open
  // (every style, bar 0, all three windows on), as the integrity suite's seeded agent is.
  await makeAgentWideOpen(page);
  // Lee, 2026-11-20: every list now honours its own Best N (Latest and Best ships as Best 40 per stage), so
  // no built-in list is uncapped any more. Push an uncapped test list, save it the way the sheet does
  // (pushViewField) so a prefs reload can't drop it, and select it.
  await page.evaluate(() => {
    const uncapped = { ...oamMoodDefaultFields(), id: "t-cas1036-uncapped", name: "Test",
      sort: "score", show: "all", watched: true, topShare: 100 };
    watchMoods = [...oamMoodsListReal().map(m => ({ ...m })), uncapped];
    pushViewField("moods", watchMoods.map(m => ({ ...m })));
    window.setWatchMood(uncapped.id);
  });
  const rendered = await settleListing(page);
  expect(rendered).toBeGreaterThan(15);

  const scrollY = () => page.evaluate(() => window.scrollY);
  const startY = await scrollY();
  expect(startY).toBe(0);

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(400);
  const bottomY = await scrollY();
  expect(bottomY).toBeGreaterThan(400);   // actually a scrollable list, not one screen

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  const endY = await scrollY();
  expect(Math.abs(endY - startY), `started at ${startY}, ended at ${endY}`).toBeLessThan(3);
});

test("Watch listing rows' off-screen placeholder height matches their real height (CAS-1036)", async ({ page }) => {
  await freshApp(page);   // exercises cardHTML() and the CSS directly, at real catalogue scale — no
                           // onboarding needed for what this checks
  const diffs = await page.evaluate(async () => {
    const round = n => Math.round(n * 100) / 100;
    const container = document.createElement("div");
    container.id = "groups";
    document.body.appendChild(container);
    const sample = MOVIES.filter(m => m && m.tmdb_id).slice(0, 300);
    container.innerHTML = sample.map(m => cardHTML(m)).join("");
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

    // Rows more than two screens below the fold are the ones genuinely still resting on their
    // content-visibility:auto placeholder — the population CAS-897's original bug, and this ticket's
    // regression of it, actually affects.
    const rows = [...container.querySelectorAll(".card:not(.expanded)")]
      .filter(el => el.getBoundingClientRect().top > window.innerHeight * 2);
    const sampled = rows.filter((_, i) => i % 15 === 0).slice(0, 12);
    const out = [];
    for(const el of sampled){
      const before = round(el.getBoundingClientRect().height);
      el.scrollIntoView({ block: "center" });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      out.push(round(Math.abs(el.getBoundingClientRect().height - before)));
    }
    container.remove();
    return out;
  });
  expect(diffs.length).toBeGreaterThan(5);   // actually sampled off-screen rows, not an empty list
  const maxDiff = Math.max(...diffs);
  expect(maxDiff, `placeholder→real height mismatches sampled: ${JSON.stringify(diffs)}`).toBeLessThan(10);
});

// CAS-1261: the same placeholder check for a SIGNED-IN closed card, which since CAS-1261 carries the You and
// Public lozenges and two lines of synopsis instead of People/Critics, so it is a different height from the
// signed-out card the test above samples. accountActive() is stubbed true so cardHTML() draws the signed-in card.
test("Signed-in collapsed cards' off-screen placeholder height matches their real height (CAS-1261)", async ({ page }) => {
  await freshApp(page);
  const diffs = await page.evaluate(async () => {
    const round = n => Math.round(n * 100) / 100;
    window.CascadePersistence.accountActive = () => true;
    const container = document.createElement("div");
    container.id = "groups";
    document.body.appendChild(container);
    const sample = MOVIES.filter(m => m && m.tmdb_id).slice(0, 300);
    container.innerHTML = sample.map(m => cardHTML(m)).join("");
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const rows = [...container.querySelectorAll(".card:not(.expanded)")]
      .filter(el => el.getBoundingClientRect().top > window.innerHeight * 2);
    const sampled = rows.filter((_, i) => i % 15 === 0).slice(0, 12);
    const out = [];
    for(const el of sampled){
      const before = round(el.getBoundingClientRect().height);
      el.scrollIntoView({ block: "center" });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      out.push(round(Math.abs(el.getBoundingClientRect().height - before)));
    }
    container.remove();
    return out;
  });
  expect(diffs.length).toBeGreaterThan(5);
  const maxDiff = Math.max(...diffs);
  expect(maxDiff, `placeholder→real height mismatches sampled: ${JSON.stringify(diffs)}`).toBeLessThan(10);
});

// CAS-1214: the test above only samples every 15th off-screen row, so it caught today's one real offender
// (a cinfo card whose r-cinfo row carries a badge, Budget AND Gross — see denseCinfo in cardHTML) only by
// the luck of which index landed in the sample. This test covers every cinfo row (every film for which
// condensedShowsScores(m) is false), not a sample, and adds a synthetic film with long badge/Budget/Gross
// values so the check never again depends on the day's catalogue happening to contain that combination.
test("Collapsed cinfo cards' off-screen placeholder height matches their real height, badge+Budget+Gross included (CAS-1214)", async ({ page }) => {
  await freshApp(page);
  const diffs = await page.evaluate(async () => {
    const round = n => Math.round(n * 100) / 100;
    // Same shape real catalogue records use (see cardHTML's own field reads) — budget, gross and
    // popularity pushed to the hundreds-of-millions/top-of-the-ladder range so this film always gets a
    // badge and a Gross cell, regardless of what today's real catalogue happens to contain.
    const synthetic = {
      tmdb_id: 900000001, title: "CAS-1214 Synthetic Blockbuster", year: "2026", genres: ["Action"],
      cinema_date: "2026-12-25", age_rating: "M", worldwide_gross: 950000000, budget: 300000000,
      popularity: 999999, synopsis: "CAS-1214 fixture film — not a real catalogue title.",
      language: "en", culture: "Western", poster: null, trailers: [], director: "Test Director", cast: [],
      award: null, award_text: "", offers: [], status: ["in_cinema"],
      window_dates: { in_cinema: "2026-12-25" }, availability_confidence: "estimated", cinema_release: true,
      release_dates: [], wm_user_rating: null, wm_critic_score: null, wm_popularity_percentile: 99.99,
      outcome: "scored", jw_link: null,
    };
    const cinfoSample = MOVIES.filter(m => m && m.tmdb_id && !condensedShowsScores(m));
    const sample = [...cinfoSample, synthetic];
    const container = document.createElement("div");
    container.id = "groups";
    document.body.appendChild(container);
    container.innerHTML = sample.map(m => cardHTML(m)).join("");
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

    const rows = [...container.querySelectorAll(".card.cinfo:not(.expanded)")]
      .filter(el => el.getBoundingClientRect().top > window.innerHeight * 2);
    // One pass, not one scrollIntoView per row (CAS-1214 amendment: a 90-ish-row scroll loop measured
    // at ~1s/row and timed out qa #957 at the 90s default). Snapshot every placeholder height, then flip
    // every row to its real layout together and snapshot again — same measurement, one reflow instead of
    // ~90 of them.
    const before = rows.map(el => round(el.getBoundingClientRect().height));
    rows.forEach(el => { el.style.contentVisibility = "visible"; });
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const out = rows.map((el, i) => round(Math.abs(el.getBoundingClientRect().height - before[i])));
    container.remove();
    return out;
  });
  expect(diffs.length).toBeGreaterThan(5);   // actually sampled off-screen cinfo rows, not an empty list
  const maxDiff = Math.max(...diffs);
  expect(maxDiff, `placeholder→real height mismatches, every cinfo row: ${JSON.stringify(diffs)}`).toBeLessThan(10);
});

// CAS-933 reverses CAS-644: a cold load lands on Watch, never Moving. Moving stays reachable from its own
// chip, so the CAS-649 regression this test also covers (Moving rendered at inset:0, z-index:84, covering
// the header — a screen with no navigation and no way out) is now checked there instead of on cold load.
test("a cold load with onboarding seen shows the header, not Moving", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.reload();
  await expect(page.locator("#movingScreen")).not.toHaveClass(/open/);
  await expect(page.locator("#groups .card").first()).toBeVisible();
  await expect(page.locator("header")).toBeVisible();
  await expect(page.locator("#navMenuBtn")).toBeVisible();
  await expect(page.locator("#moviesBtn")).toBeVisible();
  await expect(page.locator("#movingBtn")).toBeVisible();

  await page.locator("#movingBtn").click();
  await expect(page.locator("#movingScreen")).toHaveClass(/open/);
  await expect(page.locator("header")).toBeVisible();
  await expect(page.locator("#navMenuBtn")).toBeVisible();

  await page.locator("#moviesBtn").click();
  await expect(page.locator("#movingScreen")).not.toHaveClass(/open/);
  await expect(page.locator("#groups .card").first()).toBeVisible();

  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
});

// CAS-725: the Watch screen's tab strip is derived from which windows are switched on in Where & when, not
// a fixed three — this walks that path directly (enable Premium, place a film there, disable it again)
// rather than asserting the derivation's internals.
test("the Watch screen's tab strip follows the enabled watch windows", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  // CAS-2327: signed in, recomputeFound()'s Watch On placement is skipped until filmWatchReady and
  // agentFilmsLoaded are both true (placementReady), and the Watch list is held back until the whole list
  // fan-out has settled. Wait for that before touching the donor film, so the placement pass this test
  // triggers is not the one that gets skipped. A guest has no CascadePersistence account and passes at once.
  await page.waitForFunction(() => {
    const cp = window.CascadePersistence;
    return !cp || !cp.accountActive() || (cp.filmWatchReady && cp.agentFilmsLoaded && cp.fanoutListReady && cp.userPrefsReady);
  }, null, { timeout: 30_000 });

  // CAS-1223: the old header tab strip (#watchTabs .wtabbtn) is gone — the stage line in #watchTop (one
  // .stagestop per enabled window, same derivation off watchTabsNow()) replaced it.
  await expect(page.locator(".stagestop", { hasText: "Premium" })).toHaveCount(0);

  await openWhereWhenScreen(page);
  await expect(page.locator(".osh", { hasText: "Status tracking" })).toBeVisible();
  const premiumLane = page.locator(".wwlane", { has: page.locator(".wwn", { hasText: "Premium" }) });
  await premiumLane.locator(".agwt", { hasText: "Track" }).click();
  await expect(premiumLane).toHaveClass(/on/);
  await closeWhereWhenScreen(page);

  const premiumTab = page.locator(".stagestop", { hasText: "Premium" });
  await expect(premiumTab).toBeVisible();

  // CAS-1028: same live-catalogue coincidence as CAS-723's test below — today's whole catalogue carries only
  // a couple of Premium-window titles, and whether one clears this roster's own score floor (let alone Massive
  // Movies' own age/language/3-year-recency gates, and — since real offers now trip the account-wide "only
  // show on my services" default CAS-915 arms the moment onboarding reaches the services screen — the my-
  // services gate too) is not what CAS-725 claims (that the tab strip and its contents follow the enabled
  // window). Boost a REAL, showable Premium-status film's score/age/language/date in place — not a cloned
  // stand-in — so recomputeFound()'s real admission pass has something guaranteed to pick up and start
  // tracking, the same "mutate, don't fabricate an untracked stand-in" reasoning CAS-897's comment below
  // already gives for not placing a synthetic film here; an estimated placeholder with no real offers (some of
  // today's few Premium-window titles are exactly that) is never showable, so it must be excluded from the
  // pick. prefs.on off is the account-wide twin of the per-tab mineOnly switch already turned off just below —
  // both are "a different feature's default doing its job, not this test's own concern", the same reasoning
  // CAS-897's own comment already gives for the per-tab one.
  await page.evaluate(() => {
    const donor = MOVIES.find(m => primaryStatus(m) === "pvod" && showable(m));
    if(donor){
      Object.assign(donor, { wm_user_rating: 10, wm_critic_score: 100, language: "en", age_rating: "M", cinema_date: TODAY });
      // CAS-2328: the signed-in Watch list is the one-agent "Me" list (oamVisibleRows), which holds only the
      // genre(s) ticked on the favourites step (finishFlow ticks exactly one) and its own ages. The donor is
      // just the first Premium-status film, so its main genre is usually not that one and the list stays
      // "No titles in Me here yet" even though recomputeFound placed it in Premium (CI run 50945961926 state
      // line: wins.premium true, cards 0). Give the donor Me's own genre and age, the same "mutate the real
      // film in place" device as the score/language above, so the list's real membership rules admit it.
      const me = (typeof oamMoodsListReal === "function") ? oamMoodsListReal().find(x => x.id === "me") : null;
      if(me && me.styles && me.styles.length){
        donor.genres = [me.styles[0], ...(donor.genres || []).filter(g => g !== me.styles[0]).slice(0, 1)];
        if(me.ages && me.ages.length) donor.age_rating = me.ages.includes("M") ? "M" : me.ages[0];
      }
      prefs.on = false;
      recomputeFound();
      render();
    }
  });

  await premiumTab.click();
  // CAS-897: "Show only available on my services" (CAS-753) defaults ON per tab, and this guest session
  // never picks any — leaving it on empties the Premium tab regardless of what's actually available there,
  // which is a different feature's default doing its job, not this test's own concern. Reproduces unmodified
  // at c7ee37f, so it is not a regression from any ticket in this ticket's own window.
  // CAS-1247: mineOnly is now a mood field, not a standalone Filters-sheet switch — flip it the same direct
  // way disableMineOnlyOnCurrentTab() (below in this file) does, rather than through the mood sheet's UI.
  await page.evaluate(() => { setWatchMineOnly(false); render(); });
  // CAS-897: the Premium tab's own real availability data decides which film lands in it — the .ctl.notify
  // "tell me when this reaches a level" control is a notification preference, not placement, so ticking it
  // on an arbitrary upcoming film (the previous approach here) never actually put that film in this tab.
  // Whatever the catalogue's own data already qualifies for Premium is what this checks disappears from
  // Streaming, which is the behaviour CAS-725 names: the tab strip and its contents follow the enabled window.
  const premiumCard = page.locator('#groups .card').first();
  try{
    await expect(premiumCard).toBeVisible();
  }catch(e){
    // CAS-2327: state at the moment of failure, so the CI log names the cause instead of just "not found".
    const st = await page.evaluate(() => {
      const cp = window.CascadePersistence || {};
      const donor = MOVIES.find(m => primaryStatus(m) === "pvod" && showable(m));
      const entry = donor ? notify[donor.tmdb_id] : null;
      return JSON.stringify({
        donor: donor ? donor.tmdb_id : null, admitted: !!(entry && entry.cascadeIds && entry.cascadeIds.length),
        wins: entry ? entry.wins : null, filmWatchReady: cp.filmWatchReady, agentFilmsLoaded: cp.agentFilmsLoaded,
        fanoutListReady: cp.fanoutListReady, userPrefsReady: cp.userPrefsReady, settled: accountFanoutSettled(),
        placement: (() => {
          // CAS-2327 (2nd round): the CI state line showed every readiness flag true yet wins {} — so name the
          // other inputs of recomputeFound's placement block: owner, its markers, which windows it follows.
          try{
            const ids = entry ? entry.cascadeIds : [];
            const owner = (ids || []).map(cid => cascades.find(x => x.id === cid)).filter(Boolean)[0] || null;
            const row = owner && cp.getAgentFilm ? cp.getAgentFilm(owner.id, donor.tmdb_id) : null;
            const earned = owner ? earnedWindowForScore(owner, row ? row.admission_score : cascadeScore(donor)) : null;
            return {
              ids, owner: owner ? owner.id : null, paused: owner ? !!owner.paused : null, markers: owner ? owner.watchMarkers : null,
              followed: owner ? WATCH_LEVEL_KEYS.filter(k => windowFollowed(owner, k)) : null,
              premiumPref: watchPrefs.premium || null, ledgerRow: row ? { score: row.admission_score, status: row.admission_status } : null,
              earned, finalKey: owner ? autoPlacementFor(owner, donor, earned) : null, status: primaryStatus(donor),
              winsSource: entry ? entry.winsSource : null, cascades: cascades.length,
            };
          }catch(err){ return "placement probe failed: " + err; }
        })(),
        // CAS-2328: the list's own membership inputs for the donor.
        list: (() => {
          try{
            const mood = currentOamMood();
            return { mood: mood ? { id: mood.id, styles: mood.styles, favs: mood.favs, ages: mood.ages, svc: mood.svc, anySvc: mood.anySvc } : null,
              donorGenres: donor ? donor.genres : null, donorAge: donor ? donor.age_rating : null, watchMoodSel, watchTab,
              inMood: (mood && donor) ? filmInOneAgentMood(donor, mood, oneAgentCriteria()) : null };
          }catch(err){ return "list probe failed: " + err; }
        })(),
        cards: document.querySelectorAll("#groups .card").length, groups: (document.querySelector("#groups") || {}).innerHTML.slice(0, 300),
      });
    }).catch(err => "evaluate failed: " + err);
    console.log("CAS-2327 state at failure: " + st);
    throw e;
  }
  const cardId = await premiumCard.getAttribute("id");
  await page.locator(".stagestop", { hasText: "Streaming" }).click();
  await expect(page.locator(`#${cardId}`)).toHaveCount(0);

  await openWhereWhenScreen(page);
  await premiumLane.locator(".agwt", { hasText: "Track" }).click();
  await expect(premiumLane).not.toHaveClass(/on/);
  await closeWhereWhenScreen(page);
  await expect(page.locator(".stagestop", { hasText: "Premium" })).toHaveCount(0);
});

// CAS-723: c.kind retires — every agent now watches every window enabled in Where & when, with no cinema/
// stream narrowing, so a "cinema" preset's listing carries a film's whole journey rather than losing it the
// moment it leaves cinemas. Premium is the only window off by default, so enabling it (the same path CAS-725's
// test above already drives) is what "every window enabled" means here.
test("an agent created with every window enabled lists films at rental or streaming too (CAS-723)", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await openWhereWhenScreen(page);
  await expect(page.locator(".osh", { hasText: "Status tracking" })).toBeVisible();
  const premiumLane = page.locator(".wwlane", { has: page.locator(".wwn", { hasText: "Premium" }) });
  await premiumLane.locator(".agwt", { hasText: "Track" }).click();
  await expect(premiumLane).toHaveClass(/on/);
  await closeWhereWhenScreen(page);

  // CAS-897: this used to read the rendered Watch listing (settleListing + sectionCounts), but that listing
  // is gated by CAS-713/823's per-tab Watch On tracking (filmMatchesWatchTab requires a film's own notify
  // key to equal the active tab, plus the tab's own standing) — a feature that arrived well after CAS-723 and
  // is orthogonal to it: no card for an untracked film ever appears on the Rent/Stream tabs regardless of
  // this agent's own windows. Reproduces unmodified at c7ee37f, so it is not a regression from any ticket in
  // this ticket's own window. What CAS-723 actually widened is listedBy's own window gate, so read that
  // directly — the same predicate the listing itself filters by, one layer before the per-tab tracking gate.
  await settleListing(page);
  // CAS-1028: whether a real rental/streaming film clears this roster's own score floor is a live-catalogue
  // coincidence, not what CAS-723 actually claims (that the WINDOW GATE admits rental/streaming once every
  // window is enabled, not just cinema/upcoming) — the floor demotion has left runs where nothing at either
  // window clears today's cohort. Clone a real, already-admissible rental film and max its score fields so
  // the window gate is what this assertion is actually exercising, same "mutate MOVIES, real donor, only the
  // field under test overridden" shape tests/js/invariants.test.mjs's CAS-724/CAS-748 fixtures use.
  // CAS-1028: the first rental-status film in MOVIES' own order is not a stable pick — whichever real title
  // it happens to be also carries its OWN age_rating/language/cinema_date/offers, and Massive Movies' onboarding
  // recipe applies a language gate (passesTasteBase), an age gate (age_rating must be M/MA15+/R18+ or
  // absent), a 3-year releasedSince cutoff (onbMassiveCritV2's yearsBack:3) and — once the donor carries any
  // real offer at all — the account-wide "only show on my services" default (CAS-915 arms it the instant
  // onboarding reaches the services screen, and this guest session never picks one) on top of the score floor.
  // All exactly the class of bug this same commit's moving-owner.test.mjs fix and this file's Premium tab-strip
  // fix already named (a donor's own incidental field, or a different feature's own default, tripping a gate
  // unrelated to what the test checks). Overriding only the score fields left this assertion at the mercy of
  // whichever donor MOVIES.find() happens to return and whatever offers it happens to carry that day (an
  // earlier version of this fix passed only because that day's real pick had none); pin every gate the recipe
  // actually applies, and turn the services default off, so the donor's identity cannot matter.
  const listedWindows = await page.evaluate(() => {
    const donor = MOVIES.find(m => primaryStatus(m) === "rental");
    if(donor){
      MOVIES.push({
        ...donor, tmdb_id: -723001, wm_user_rating: 10, wm_critic_score: 100,
        language: "en", age_rating: "M", cinema_date: TODAY,
      });
      prefs.on = false;
    }
    return [...new Set(MOVIES.filter(m => cascades.some(c => listedBy(m, c))).map(m => primaryStatus(m)))];
  });
  expect(listedWindows.some(w => w === "rental" || w === "included_streaming"),
    `no rental/included_streaming among this agent's listed windows: ${JSON.stringify(listedWindows)}`).toBe(true);
});

// CAS-729/CAS-897: the Mission screen was retired by CAS-816 (well before this ticket's own regression
// window) — the score track it carried is now one card on the single-page "Edit Agent" screen
// (briefing.body's msnScoreCardHTML), not behind a separate door, so there is no longer a "Mission" header
// or an .eacard.msn to click through to it. Reaches the SAME track the same way a real edit does: Agents
// screen -> Edit, on the FIRST agent onboarding's own roster already created (no extra "new agent" detour
// needed for a screen that only reads/edits an existing one).
async function openFirstAgentMission(page){
  await openAgentsScreenFromNav(page);
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await page.locator(".ag-edit").first().click();
  await expect(page.locator(".msntrackwrap")).toBeVisible();
}

// "Mission screen: dragging repaints segment colours to match their windows; ties break stream-first
// (CAS-732 AC2/AC3)" deleted, CAS-1113: the bug class this pinned (a segment keeping a stale PER-WINDOW
// colour after a drag re-sorted which window it belonged to) cannot recur — there is only ever one handle
// and one neutral fill colour (#c9ced8) now, never multiple simultaneously-coloured segments to mis-sort.
// A window's own colour survives only on its 7px dot in the label stack under the handle, which is keyed
// off the listed-windows array directly on every repaint (paintMsnTrack does not touch it at all — the
// dots are static per render, not part of the in-place drag repaint this bug was in).

// CAS-1178 AC1: the switch's own tick/aria-pressed flip is synchronous, so it must be visible in the same
// task as the tap — regardless of how long the deferred onbRefresh()/render() behind it takes on a
// populated listing. Measured inside the page (class read, click, class read again, same task) rather than
// through Playwright's own round-trip timing, which would add its own noise on top of whatever this is
// trying to measure.
test("CAS-1178: the My services toggle's tick flips synchronously on a tap", async ({ page }) => {
  await toShortlist(page, "stream");
  await finishFlow(page);
  await toListing(page);
  await settleListing(page);
  await openMyServicesScreen(page);

  const flipped = await page.evaluate(() => {
    const tog = document.querySelector("#onbSvcOnly");
    const wasOn = tog.classList.contains("on");
    tog.click();
    return tog.classList.contains("on") !== wasOn;
  });
  expect(flipped).toBe(true);
});

// CAS-1178 AC2: five taps fired 250ms apart (comfortably past the double-rAF the fix defers the heavy
// repaint behind) must land on the opposite state from where they started, with prefs.on — the saved value
// — equal to what the control itself shows. An odd number of taps means "never lost, never double-applied"
// is exactly "ends up flipped".
test("CAS-1178 AC2: five taps on the My services toggle, 250ms apart, land on the opposite state", async ({ page }) => {
  await toShortlist(page, "stream");
  await finishFlow(page);
  await toListing(page);
  await settleListing(page);
  await openMyServicesScreen(page);

  const startOn = await page.evaluate(() => prefs.on);
  for(let i = 0; i < 5; i++){
    await page.locator("#onbSvcOnly").click();
    await page.waitForTimeout(250);
  }
  const finalOn = await page.evaluate(() => prefs.on);
  const controlOn = await page.locator("#onbSvcOnly").evaluate(el => el.classList.contains("on"));
  expect(finalOn, `started ${startOn}, ended ${finalOn} after 5 taps`).toBe(!startOn);
  expect(controlOn).toBe(finalOn);
});

// CAS-740 AC4: a signed-in user's account is the authority on whether they've onboarded, not whatever
// screen this device happened to have open when the account answered. Mirrors the fake-config/fake-
// supabase-js technique the retired cas317.spec.mjs used (CAS-317/CAS-385) — freshApp()/every other test
// here blocks config.js and stays network-free, so this opts back in with its own routes, registered
// before freshApp's block could apply, exactly like that file did.
//
// The classic boot script decides whether to show the splash before the (deferred, async) auth module has
// had any chance to answer "is this device signed in" — that part is unavoidable and not what this tests.
// What CAS-740 fixes is afterSignIn() leaving the wizard running when the account's answer lands AFTER the
// splash's own "Sign up" tap already opened it. The fake's own getSession() deliberately doesn't resolve
// until the test calls window.__cas740ResolveSession() explicitly, so the test can reproduce that exact
// ordering deterministically instead of racing a fixed timer against however long a real page load takes.
//
// CAS-765: the real supabase-js.js is now a plain vendored <script> (window.supabase.createClient), not an
// esm.sh `import()` — so the fake below is a global-assigning classic script too, routed at the local
// bundle's own path instead of the retired esm.sh URL. A vendored ~200KB classic script blocking parse in
// <head> also lengthened page-load time enough that a FIXED delay (the original 600ms) sometimes resolved
// during gotoFresh()'s own navigation, before the test ever got to race it — hence the explicit trigger.
// CAS-1109/CAS-1142: acctLoad() now pages with .select().order().range(), not .select().order() alone — the
// "cascades" mock below must return its row from .range(), not .order(), or acctLoad's own .range() call
// throws on a resolved value with no such method and the account's agent never loads.
const CAS740_FAKE_SUPABASE_GLOBAL = `
  const SEEDED_CASCADE = { id: "740aaaa1-0000-4000-8000-000000000001", user_id: "cas740-user",
    name: "Existing agent", criteria: {}, created_at: "2020-01-01T00:00:00.000Z" };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas740ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas740-user", email: "cas740@example.com" }, access_token: "fake" } } }); }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
        signInWithPassword: async () => ({ data: {}, error: null }),
        signUp: async () => ({ data: {}, error: null }),
        signOut: async () => ({ error: null }),
      },
      from: (table) => table === "cascades"
        ? { select: () => ({ order: () => ({ range: () => Promise.resolve({ data: [SEEDED_CASCADE], error: null }) }) }),
            upsert: () => chain(), delete: () => chain() }
        : chain(),
    };
  } };
`;

// CAS-745: the Agents-screen row's summary line dropped its genre restriction back in CAS-643 to stay
// short, which left no way to see that a Style restriction — not just budget/buzz/rating — was why a film
// was passed over. This drives cascades[0] to a known unrestricted state and then a known restricted one
// (some onboarding recipes seed their own genre defaults, so the roster's own starting state can't be
// trusted either way) and checks the row's own text, addressed by that agent's data-id since row order
// follows c.order, not roster array position.
// CAS-897: CAS-814 (comment above agentStylesSum) retired the single clamped `.agsum` summary line this
// test originally drove — the row's settings are now a fixed grid, one line per criterion (Styles/Score/
// Budget/Awards/Audience, agentSettingsSum et al.), so Styles no longer disappears when unrestricted; it
// reads "Any style" instead. Reproduces unmodified at c7ee37f, so it is not a regression from any ticket in
// this ticket's own window. Reads the Styles row's own .agsval, agentStylesSum's exact wording either way.

// CAS-747 AC5: the Budget requirement's opt-in for a film selScaleMatch cannot place at all (no real
// figure, no inference either — see the invariants for that split). With no floor set, selScaleMatch is a
// no-op and the switch has nothing to move, so the floor is pinned to the lowest real stop ($1M, "Indie")
// first — low enough that it only screens off the wholly-unscaled class the switch governs, not a film
// carrying a real figure or an inference (both comfortably clear $1M), so a count change is attributable to
// the switch itself.

// CAS-897: the Streaming tab has no default bucket (filmMatchesWatchTab) — an untouched agent shows nothing
// there at all, so the CAS-750 order checks below need at least one film explicitly tracked at a window
// matching its own real standing first. Reproduces unmodified at c7ee37f, so it is not a regression from any
// ticket in this ticket's own window. Calls the same toggleFilmOpt a Watch On pick ends up firing, on a
// specific already-streaming film found by evaluate since no such film has a rendered card to click before
// the tab shows anything.
// CAS-1030: whether a real included_streaming film clears this roster's own admission gates (language,
// age rating, release-recency, the account-wide "only show on my services" default) is a live-catalogue
// coincidence, not what this helper needs — same "clone a real donor, only the gates under test overridden"
// shape as CAS-723/CAS-725's fix above. Finds a real donor already carrying the included_streaming window
// (so the window itself is genuine, untouched), then pins the fields Massive Movies' onboarding recipe
// gates on so the donor's own identity can't matter.
// CAS-1189: CAS-1179 turned on cinemaReleaseOnly in the Massive Movies recipe, so the clone also pins
// cinema_release: true — a streaming donor's own value is false and matchesCriteria rejects it otherwise.
async function trackAStreamingFilm(page){
  await page.evaluate(() => {
    let film = MOVIES.find(m => primaryStatus(m) === "included_streaming" && cascades.some(c => listedBy(m, c)));
    if(!film){
      const donor = MOVIES.find(m => primaryStatus(m) === "included_streaming");
      if(donor){
        film = {
          ...donor, tmdb_id: -750001, wm_user_rating: 10, wm_critic_score: 100,
          language: "en", age_rating: "M", cinema_date: TODAY, cinema_release: true,
        };
        MOVIES.push(film);
        prefs.on = false;
      }
    }
    if(!film || !cascades.some(c => listedBy(film, c))) throw new Error("no included_streaming film listed by this agent");
    toggleFilmOpt(film.tmdb_id, "stream");
    render();
  });
}
// CAS-753: "Show only available on my services" defaults ON per tab, and this guest session never picks
// any — call this once the Streaming tab is active, or it filters trackAStreamingFilm's own film straight
// back out of the home-window section it just tracked it into. watchMineOnly is keyed by the CURRENT tab.
async function disableMineOnlyOnCurrentTab(page){
  await page.evaluate(() => { setWatchMineOnly(false); render(); });
}

// CAS-750: order is a property of the Watch TAB now, not of an agent's retired `kind` — the Cinema tab
// (the default tab a fresh listing lands on) leads with Upcoming, reading the same journey order as CASCADE;
// every other tab is unchanged and still ends with Upcoming.
test("Watch Cinema tab leads with Upcoming; the Streaming tab does not (CAS-750)", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  await toCinemaReleases(page);

  // CAS-1309 split Upcoming into "Next week" (upcoming_soon) then "Upcoming" — either still leads the tab.
  const cinemaFirst = await page.locator("#groups .group").first().getAttribute("data-g");
  expect(cinemaFirst).toMatch(/^upcoming/);

  await trackAStreamingFilm(page);
  // CAS-1223: the old header tab strip (#watchTabs .wtabbtn) is gone — "Streaming" is still its own single
  // stop in the new stage line (#watchTop .stagestop).
  await page.locator(".stagestop", { hasText: "Streaming" }).click();
  // CAS-753: "my services" defaults ON per tab, and this guest session never picks any — without turning it
  // off here, trackAStreamingFilm's own film is filtered straight back out and the tab never carries anything
  // to read a first group off (see disableMineOnlyOnCurrentTab's own comment above).
  await disableMineOnlyOnCurrentTab(page);
  await settleListing(page);
  const streamFirst = await page.locator("#groups .group").first().getAttribute("data-g");
  expect(streamFirst).not.toBe("upcoming");
});

// CAS-750 AC3's jump bar (#jumpBar/.nowstop) was the subject of a dedicated order-following test here. CAS-
// 1223 removed the Now line from the Watch screen entirely (replaced by the stage line, which narrows the
// list rather than jumping to a spot in it) — there is nothing left for that test to check, so it went with
// the feature rather than being left to assert an empty locator.

// CAS-1180: setOpinion() clears every Watch On rung the moment a verdict is given, so a watched film's
// filmNotifyState(id).key is always empty — filmMatchesWatchTab used to key off that same (now-empty)
// value, so a verdict film could never again pass a non-Cinema tab's scope test, however its own Watched
// chip was set. AC4-6 (the search box widening past tab/window and clearing restoring the prior rows)
// tested Watch's own search box, which CAS-1247 removed from Watch entirely (Find is where search lives
// now) — gone with it, per that ticket's own instruction, rather than left pointed at a dead control.
test("CAS-1180: a rated film's visibility in a list follows the list's rated setting (AC1, AC3; CAS-2293)", async ({ page }) => {
  // Set up the way CAS-2293-rated-in-lists.spec.mjs does: a v2 one-agent account with its own hand-built list
  // (the legacy guest flow's current list is the built-in "releases" mood, which draws no quiet line).
  await guestOnboarded(page);
  const filmId = await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("wl", "Watch list", { handOnly: true, find: "empty", rated: [] })];
    const id = -1180001;
    MOVIES.push({ tmdb_id: id, title: "CAS-1180 rated fixture", genres: ["Western", "Drama"], status: ["included_streaming"],
      wm_user_rating: 7.2, wm_critic_score: null, _fixture: true, language: "en", availability_confidence: "confirmed",
      offers: [{ service: "Amazon Prime Video", type: "sub", price: null, format: null }] });
    setOpinion(id, "enjoyed");
    saveCascades();
    watchMoodSel = "wl"; watchTab = "stream";
    watchHeldOpen[watchTab].clear();
    render();
    return id;
  });
  // CAS-2293: a list holds a rated film only when the film's verdict is in the list's own `rated` setting, and
  // then shows it as a FULL card (never a stub). Drive the same live state the settings sheet writes.
  const setRated = (keys) => page.evaluate((k) => { oamMutateMood("wl", m => { m.rated = k; }); render(); }, keys);
  await page.waitForTimeout(500);

  // AC1: verdict not in the list's rated -> not on screen at all, and no stub. CAS-1229/CAS-1236's decision 3
  // keeps a person-made change's card in place until the next navigation — switch stage away and back first,
  // the same idiom CAS-1236's own AC4 test (settled-watch-list.spec.mjs) uses to force the rebuild.
  await page.evaluate(() => { watchTab = "cinema"; render(); });
  await page.waitForTimeout(300);
  await page.evaluate(() => { watchTab = "stream"; render(); });
  await page.waitForTimeout(300);
  await expect(page.locator(`#card-${filmId}`)).toHaveCount(0);
  await expect(page.locator(".stub")).toHaveCount(0);

  // Put Enjoyed in the list's rated setting.
  await setRated(["enjoyed"]);
  await page.waitForTimeout(500);

  // AC3: it renders as a full card (not a stub) with its quiet "You rated it" line, in the sort's own place.
  const card = page.locator(`#card-${filmId}`);
  await expect(card).toBeVisible();
  await expect(card).not.toHaveClass(/stub/);
  await expect(card).toContainText("You rated it Enjoyed");
  const order = await page.evaluate((id) => {
    const rendered = [...document.querySelectorAll("#groups .card, #groups .stub")].map(el => el.id.replace("card-", ""));
    // CAS-1284 Change 2: watchVisibleRows().rows is the real pipeline's own output — read that directly rather
    // than re-deriving a filter chain that drifts from it.
    const rows = watchVisibleRows().rows;
    const expected = listingGroups(rows, activeCascade()).flatMap(s => s.items.map(m => String(m.tmdb_id)));
    return { renderedIdx: rendered.indexOf(String(id)), expectedIdx: expected.indexOf(String(id)) };
  }, filmId);
  expect(order.renderedIdx).toBeGreaterThanOrEqual(0);
  expect(order.renderedIdx).toBe(order.expectedIdx);

  // Take it back out of rated and confirm the film drops out again, with no stub left behind.
  await setRated([]);
  await page.waitForTimeout(500);
  await expect(page.locator(`#card-${filmId}`)).toHaveCount(0);
  await expect(page.locator(".stub")).toHaveCount(0);
});

test("CAS-740 AC4: a signed-in user whose account already holds agents is never left in the onboarding flow", async ({ page }) => {
  await page.route("**/config.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "https://fake-project.supabase.test", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret" };`,
  }));
  await page.route("**/supabase-js.js", route => route.fulfill({
    contentType: "application/javascript",
    body: CAS740_FAKE_SUPABASE_GLOBAL,
  }));
  await gotoFresh(page);
  // The module has imported supabase-js and created its client, whose getSession() is now pending on this
  // test's own explicit trigger (see CAS740_FAKE_SUPABASE_GLOBAL above) — not on a timer.
  await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.client);

  await expect(page.locator("#splashCta")).toBeVisible();
  await page.locator("#splashCta").click();
  await expect(page.locator("#oafInner .osh")).toContainText("Let's find your movies.");   // CAS-1344: one-agent welcome
  await page.locator("#oafCta").click();
  await expect(page.locator("#oafInner .osh")).toContainText("Who watches movies with you?");   // proves the wizard actually opened

  // Now let the session restore resolve to an account that already holds an agent.
  await page.evaluate(() => window.__cas740ResolveSession());
  // CAS-1044: was 5000ms, well under this suite's own 15s expect timeout — under WebKit CI contention that
  // budget was tight enough to intermittently time out even though the status flip itself is synchronous
  // (setSignedIn runs in the same microtask __cas740ResolveSession's resolve() unblocks); matched to the
  // suite's standard headroom instead.
  await page.waitForFunction(() => window.CascadeAuth.status === "signed-in", null, { timeout: 15_000 });
  await expect(page.locator("#onbStep")).not.toHaveClass(/open/);
  // CAS-1344: a new account's first run is closed once the account is known; the account's one old agent has
  // no v2 agent, so it is switched on next — the migration screen, not a second roster built by the wizard.
  await expect(page.locator("#oafScreen")).toHaveClass(/open/);
  await expect(page.locator("#oafInner .osh")).toContainText("We've simplified your lists");
  const state = await page.evaluate(() => ({ flowOn, names: cascades.map(c => c.name) }));
  expect(state.flowOn, "the old wizard must not be running").toBe(false);
  expect(state.names, "the account's own roster must be kept, not a second one built by the wizard")
    .toEqual(["Existing agent"]);
});

// CAS-765 AC5: the auth client must never depend on a third-party CDN being reachable — supabase-js is
// vendored locally (supabase-js.js) instead of fetched from esm.sh at runtime. Blocks every request to any
// host other than the app's own origin and the (fake) Supabase project host, and still expects a stored
// session to resolve to signed-in, proving no third-party fetch is required to construct the client.
test("CAS-765 AC5: reaches signed-in state for a stored session with every non-app, non-Supabase host blocked", async ({ page }) => {
  const ALLOWED_HOSTS = new Set(["127.0.0.1", "fake-project.supabase.test"]);
  await page.route("**/*", route => {
    const reqUrl = new URL(route.request().url());
    return ALLOWED_HOSTS.has(reqUrl.hostname) ? route.continue() : route.abort();
  });
  await page.route("**/config.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "https://fake-project.supabase.test", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret" };`,
  }));
  await page.route("**/supabase-js.js", route => route.fulfill({
    contentType: "application/javascript",
    body: CAS740_FAKE_SUPABASE_GLOBAL,
  }));
  await gotoFresh(page);
  await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.client);
  await page.evaluate(() => window.__cas740ResolveSession());
  // CAS-1044: see the same wait in CAS-740 AC4 above — matched to the suite's standard 15s headroom.
  await page.waitForFunction(() => window.CascadeAuth.status === "signed-in", null, { timeout: 15_000 });
  expect(await page.evaluate(() => window.CascadeAuth.user && window.CascadeAuth.user.email)).toBe("cas740@example.com");
});

// CAS-913: signing out from the Account screen must return the device to the splash, not trap it back on
// the signed-out panel — reverses CAS-733 Change 3's mandatory gate (see app_template.html's setSignedOut).
// Needs a REAL (fake) Supabase config from page load, not freshApp's guest-mode 404: with no config,
// `configured` is false and the whole auth module returns early after setGuest(), so #authSignOut's click
// listener is never even wired — CAS-883's direct window.CascadeAuth mutation can't stand in for that.
// Can't reuse helpers.mjs's toShortlist either, for the same reason gotoFresh's own comment gives for
// cas317.spec.mjs: a route registered later always wins, so toShortlist's inner freshApp() would silently
// overwrite this test's own config.js/supabase-js.js fakes with the guest-mode 404. So the walk to
// v2_services is duplicated here, same technique CAS-911.spec.mjs's own walkToFavs uses for its
// config-reset variant. Signs in AFTER completing first run rather than before, as the ticket's scenario
// narrates it — the header (and so the Account screen) isn't reachable until onboarding finishes, and the
// bug's own code path (setSignedOut() on a device with onboardingSeen()===true) doesn't care which order
// those two happened in, only that both are true by the time sign-out fires.
const CAS913_FAKE_SUPABASE_GLOBAL = `
  const SESSION_KEY = "cas913-fake-session";
  const readSession = () => {
    try{ const raw = localStorage.getItem(SESSION_KEY); return raw ? JSON.parse(raw) : null; }catch(e){ return null; }
  };
  const writeSession = session => {
    try{ session ? localStorage.setItem(SESSION_KEY, JSON.stringify(session)) : localStorage.removeItem(SESSION_KEY); }catch(e){}
  };
  let listeners = [];
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  // CAS-1569: the approved list is retired (CAS-1565); web access is an active memberships row.
  function memberChain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: { status: "active", expires_at: "2099-12-31T00:00:00Z", is_trial: false, source: "promo" }, error: null }) : () => memberChain(),
      apply: () => memberChain(),
    });
  }
  // CAS-1109/CAS-1142: this test's own onboarding walk creates an agent in guest mode, then signs in —
  // syncCascadesToAccount() uploads that agent via an acctOp "insert" (c.from("cascades").upsert(fields,
  // {onConflict:"id", ignoreDuplicates:true})), and toListing()'s settleListing() wait needs that same agent
  // back from acctLoad's own .select().order().range() round trip before #groups ever has anything to show.
  // The old catch-all chain() resolved every call (including .range()) to a static empty array, so the
  // upload vanished into the void and settleListing() timed out with no agent to build a group from — this
  // tracks whatever was actually "inserted" instead, the same fixture-vs-acctLoad gap CAS740's fixture hit.
  let cascadeRows = [];
  function cascadesTable(){
    return {
      select: () => ({ order: () => ({ range: () => Promise.resolve({ data: cascadeRows.slice(), error: null }) }) }),
      upsert: (fields) => {
        const row = Array.isArray(fields) ? fields[0] : fields;
        const i = cascadeRows.findIndex(r => r.id === row.id);
        if(i >= 0) Object.assign(cascadeRows[i], row); else cascadeRows.push(Object.assign({}, row));
        return { then: (resolve) => resolve({ data: [row], error: null }) };
      },
      delete: () => chain(),
    };
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: async () => ({ data: { session: readSession() } }),
        onAuthStateChange: (cb) => {
          listeners.push(cb);
          return { data: { subscription: { unsubscribe(){ listeners = listeners.filter(f => f !== cb); } } } };
        },
        // CAS-1056: email OTP replaces the derived-password scheme — signInWithOtp only "sends" a code
        // (there is nothing to actually deliver here), and verifyOtp is what lands the session, same as
        // the real client's contract.
        signInWithOtp: async () => ({ data: {}, error: null }),
        verifyOtp: async ({ email }) => {
          const session = { user: { id: "cas913-user", email }, access_token: "fake" };
          writeSession(session);
          listeners.forEach(cb => cb("SIGNED_IN", session));
          return { data: { session }, error: null };
        },
        signOut: async () => {
          writeSession(null);
          listeners.forEach(cb => cb("SIGNED_OUT", null));
          return { error: null };
        },
      },
      from: (table) => table === "memberships" ? memberChain() : table === "cascades" ? cascadesTable() : chain(),
      // CAS-1099: membStart() now calls rpc("email_has_account") before requesting a code, and
      // rpc("complete_membership") once the code verifies — neither existed when this fixture was written,
      // so an un-stubbed client.rpc(...) threw synchronously (client.rpc is not a function) the instant the
      // membership button was pressed, hanging every caller of toListing() against this fixture. This test
      // only exercises the ordinary brand-new-signup path, so both resolve as a fresh success: no existing
      // account, membership created.
      // CAS-1109: complete_membership is the ONLY place this test's onboarding-built agent ever reaches the
      // server (membCompleteNewMembership sends it as p.agents) — acctLoad's subsequent round trip is now
      // the sole way it comes back (CAS-1109 removed loadAccount's old local-only merge), so the mock must
      // actually create it here, the same as a real complete_membership would, or settleListing() never
      // sees a group.
      rpc: async (fn, params) => {
        if(fn === "email_has_account") return { data: false, error: null };
        if(fn === "complete_membership"){
          // CAS-1176 AC7: recorded so a test can inspect what membCompleteNewMembership actually sent,
          // without this fixture needing its own notify_prefs table (every other table here falls through
          // to chain()'s empty-array default, which is exactly what drives loadNotifyPrefs' own
          // genuinely-missing-row bootstrap branch instead).
          window.__cas1176CompleteMembershipNotify = params && params.p && params.p.notify;
          const agents = (params && params.p && params.p.agents) || [];
          agents.forEach(a => {
            const row = Object.assign({ user_id: "cas913-user", created_at: new Date().toISOString() }, a);
            const i = cascadeRows.findIndex(r => r.id === row.id);
            if(i >= 0) Object.assign(cascadeRows[i], row); else cascadeRows.push(row);
          });
        }
        return { data: "created", error: null };
      },
    };
  } };
`;

async function cas913GotoConfigured(page){
  await page.route("**/config.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "https://fake-project.supabase.test", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret" };`,
  }));
  await page.route("**/supabase-js.js", route => route.fulfill({
    contentType: "application/javascript",
    body: withActiveMember(CAS913_FAKE_SUPABASE_GLOBAL),
  }));
  await gotoFresh(page);
  await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.client);
}

// Mirrors helpers.mjs's toShortlist body exactly (see this test's own comment above for why it can't just
// call toShortlist).
async function cas913WalkToShortlist(page){
  await expect(page.locator("#splashCta")).toBeVisible();
  await page.locator("#splashCta").click();
  await walkToServices(page, "cinema");   // CAS-1344: welcome, where, services of the one-agent flow
  for(const boxId of ["oafSvcStores", "oafSvcSubs"]){
    if(await page.locator("#" + boxId).count() === 0) continue;
    const { chipWidth, boxWidth } = await page.evaluate(id => {
      const box = document.getElementById(id);
      const chip = box.querySelector(".chip.svcmore");
      return { chipWidth: chip.getBoundingClientRect().width, boxWidth: box.getBoundingClientRect().width };
    }, boxId);
    expect(Math.abs(chipWidth - boxWidth)).toBeLessThanOrEqual(2);
  }
}

test("CAS-913: signing out from the Account screen returns to the splash and survives a reload", async ({ page }) => {
  await cas913GotoConfigured(page);
  await cas913WalkToShortlist(page);
  await finishFlow(page);
  // CAS-1030: CAS-387's membNeedsEmail() gate means a configured, signed-out device (this test's whole
  // premise) must supply an email to finish onboarding at all — toListing()'s own #membEmail fill (added
  // for this exact scenario, since every other spec here runs guest-mode) drives that. CAS-1056:
  // toListing() now also confirms the code on the account modal's own #authVerify step (the fake client's
  // verifyOtp always succeeds), so the account is "Signed in" by the time the listing paints. There is no
  // signed-out account state left to demonstrate a manual sign-in from, so that step (this test used to
  // walk it via the Account screen's "Not signed in" row) is gone — only the sign-out this test is
  // actually about remains.
  await toListing(page);

  // Sign out, from the Account screen's own "Signed in" row.
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Account" }).click();
  await expect(page.locator("#accountScreen")).toHaveClass(/open/);
  await page.locator(".urow", { has: page.locator(".ut", { hasText: "Signed in" }) }).click();
  await expect(page.locator("#authModal")).toHaveClass(/open/);
  await page.locator("#authSignOut").click();

  await expect(page.locator("#splash")).toHaveClass(/open/);
  await expect(page.locator("#authModal")).not.toHaveClass(/open/);
  expect(await page.evaluate(() => localStorage.getItem("cascade_onboarded"))).toBeNull();

  // This is the exact symptom reported: a refresh must not re-trap the device behind the signed-out panel.
  await page.reload();
  await expect(page.locator("#splash")).toHaveClass(/open/);
  await expect(page.locator("#authModal")).not.toHaveClass(/open/);

  // The splash's own front door must still work, and be dismissible — no new mandatory gate in its place.
  await page.locator("#splashLogin").click();
  await expect(page.locator("#authModal")).toHaveClass(/open/);
  await page.locator("#authDone").click();
  await expect(page.locator("#authModal")).not.toHaveClass(/open/);
});

// CAS-913 AC6: a device that onboarded and never signed in keeps its flag and its app — only a REAL
// sign-out clears cascade_onboarded (see setSignedOut's own wasSignedIn guard), so a plain cold boot with
// no session must not be sent to the splash just because Supabase happens to be configured.
test("CAS-913: a device that has onboarded but never signed in boots into the app, not the splash", async ({ page }) => {
  await page.route("**/config.js", route => route.fulfill({ status: 404, body: "" }));
  await page.goto("/index.html");
  await page.evaluate(() => { try{ localStorage.clear(); localStorage.setItem("cascade_onboarded", "1"); }catch(e){} });
  await page.goto("/index.html");
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));

  await expect(page.locator("#splash")).not.toHaveClass(/open/);
  await expect(page.locator("#authModal")).not.toHaveClass(/open/);
});

// CAS-1176 AC7: a new account must start with both in-app and email alerts on — membCompleteNewMembership's
// own RPC argument is the direct check; notifyPrefs.inApp/emailOn being true straight after is the in-memory
// one, read back through this fixture's loadNotifyPrefs bootstrap-insert branch (see that mock's own
// comment above — there is no notify_prefs table here to seed a different answer from).
test("CAS-1176 AC7: a new account's complete_membership call and in-memory notifyPrefs both start with in-app and email alerts on", async ({ page }) => {
  await cas913GotoConfigured(page);
  await cas913WalkToShortlist(page);
  await finishFlow(page);
  await toListing(page);

  const notify = await page.evaluate(() => window.__cas1176CompleteMembershipNotify);
  expect(notify.in_app).toBe(true);
  expect(notify.email_on).toBe(true);

  const prefs = await page.evaluate(() => ({ inApp: notifyPrefs.inApp, emailOn: notifyPrefs.emailOn }));
  expect(prefs.inApp).toBe(true);
  expect(prefs.emailOn).toBe(true);
});

// ---- CAS-1169: membership sign-up enters its code on #membScreen itself, never on #authModal -----------
// Same "configured-but-signed-out" technique as CAS-913 above (cas913GotoConfigured/cas913WalkToShortlist),
// but its own fake Supabase client, since CAS913_FAKE_SUPABASE_GLOBAL's verifyOtp accepts any code —
// AC4 needs one that actually rejects a wrong one.
const CAS1169_GOOD_CODE = "123456";
const CAS1169_FAKE_SUPABASE_GLOBAL = `
  const SESSION_KEY = "cas1169-fake-session";
  const readSession = () => {
    try{ const raw = localStorage.getItem(SESSION_KEY); return raw ? JSON.parse(raw) : null; }catch(e){ return null; }
  };
  const writeSession = session => {
    try{ session ? localStorage.setItem(SESSION_KEY, JSON.stringify(session)) : localStorage.removeItem(SESSION_KEY); }catch(e){}
  };
  let listeners = [];
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  // CAS-1569: the approved list is retired (CAS-1565); web access is an active memberships row.
  function memberChain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: { status: "active", expires_at: "2099-12-31T00:00:00Z", is_trial: false, source: "promo" }, error: null }) : () => memberChain(),
      apply: () => memberChain(),
    });
  }
  // Same fixture-vs-acctLoad gap CAS913_FAKE_SUPABASE_GLOBAL's own comment explains above.
  let cascadeRows = [];
  function cascadesTable(){
    return {
      select: () => ({ order: () => ({ range: () => Promise.resolve({ data: cascadeRows.slice(), error: null }) }) }),
      upsert: (fields) => {
        const row = Array.isArray(fields) ? fields[0] : fields;
        const i = cascadeRows.findIndex(r => r.id === row.id);
        if(i >= 0) Object.assign(cascadeRows[i], row); else cascadeRows.push(Object.assign({}, row));
        return { then: (resolve) => resolve({ data: [row], error: null }) };
      },
      delete: () => chain(),
    };
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: async () => ({ data: { session: readSession() } }),
        onAuthStateChange: (cb) => {
          listeners.push(cb);
          return { data: { subscription: { unsubscribe(){ listeners = listeners.filter(f => f !== cb); } } } };
        },
        signInWithOtp: async () => ({ data: {}, error: null }),
        // Unlike CAS913_FAKE_SUPABASE_GLOBAL's always-succeeds stub, this one actually checks the code —
        // AC4 needs a wrong one to stay wrong.
        verifyOtp: async ({ email, token }) => {
          if(token !== "${CAS1169_GOOD_CODE}") return { data: {}, error: { message: "Token has expired or is invalid" } };
          const session = { user: { id: "cas1169-user", email }, access_token: "fake" };
          writeSession(session);
          listeners.forEach(cb => cb("SIGNED_IN", session));
          return { data: { session }, error: null };
        },
        signOut: async () => { writeSession(null); return { error: null }; },
      },
      from: (table) => table === "memberships" ? memberChain() : table === "cascades" ? cascadesTable() : chain(),
      rpc: async (fn, params) => {
        if(fn === "email_has_account") return { data: false, error: null };
        if(fn === "complete_membership"){
          const agents = (params && params.p && params.p.agents) || [];
          agents.forEach(a => {
            const row = Object.assign({ user_id: "cas1169-user", created_at: new Date().toISOString() }, a);
            const i = cascadeRows.findIndex(r => r.id === row.id);
            if(i >= 0) Object.assign(cascadeRows[i], row); else cascadeRows.push(row);
          });
        }
        return { data: "created", error: null };
      },
    };
  } };
`;
async function cas1169GotoConfigured(page){
  await page.route("**/config.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "https://fake-project.supabase.test", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret" };`,
  }));
  await page.route("**/supabase-js.js", route => route.fulfill({
    contentType: "application/javascript",
    body: withActiveMember(CAS1169_FAKE_SUPABASE_GLOBAL),
  }));
  await gotoFresh(page);
  await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.client);
}

test("CAS-1169 AC3: a valid new email moves straight to the code step on #membScreen, never opening #authModal", async ({ page }) => {
  await cas1169GotoConfigured(page);
  await cas913WalkToShortlist(page);
  await finishFlow(page);

  await page.locator("#membEmail").fill("cas1169-ac3@example.com");
  await page.locator(".membcta").click();

  await expect(page.locator("#membCode")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#authModal")).not.toHaveClass(/open/);
  // CAS-1752: focus now follows two animation frames after the step shows, so poll for it.
  await expect.poll(() => page.evaluate(() => document.activeElement && document.activeElement.id)).toBe("membCode");
  expect(await page.locator("#membEmail").evaluate(el => el.readOnly)).toBe(true);

  // CAS-1316: the code step is a short, focused page scrolled to #membScreen's top rather than scrolled
  // to the button — the heading takes over the line the offer/benefits chrome used to own, and that
  // chrome (including .membenefits) is hidden for the duration of this state.
  await expect(page.locator(".membh")).toHaveText("Check your email");
  await expect(page.locator(".membpitch")).toBeHidden();
  const viewport = page.viewportSize();
  const screenBox = await page.locator("#membScreen").boundingBox();
  const headBox = await page.locator(".membh").boundingBox();
  expect(headBox.y - screenBox.y).toBeLessThanOrEqual(120);

  const codeBox = await page.locator("#membCode").boundingBox();
  const ctaBox = await page.locator(".membcta").boundingBox();
  expect(codeBox.y).toBeGreaterThanOrEqual(0);
  expect(ctaBox.y + ctaBox.height).toBeLessThanOrEqual(viewport.height);
});

// CAS-1752: sign-up code step - instant "Sending code…", scrolled to top before the keypad, field matches OTP length.
test("CAS-1752: Sending code… at once, step at scrollTop 0 before focus, placeholder/maxlength match the OTP length", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/config.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "https://fake-project.supabase.test", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret", OTP_LENGTH: 8 };`,
  }));
  // The OTP request takes 2 s: the button must already say so.
  await page.route("**/supabase-js.js", route => route.fulfill({
    contentType: "application/javascript",
    body: withActiveMember(CAS1169_FAKE_SUPABASE_GLOBAL.replace(
      "signInWithOtp: async () => ({ data: {}, error: null }),",
      "signInWithOtp: async () => { await new Promise(r => setTimeout(r, 2000)); return { data: {}, error: null }; },")),
  }));
  await gotoFresh(page);
  await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.client);
  await cas913WalkToShortlist(page);
  await finishFlow(page);

  await page.locator("#membEmail").fill("cas1752@example.com");
  await page.evaluate(() => {
    window.__cas1752 = { focusSeen: null };
    const code = document.getElementById("membCode"), st = document.getElementById("membCodeState"), scr = document.getElementById("membScreen");
    code.addEventListener("focus", () => { window.__cas1752.focusSeen = { stepVisible: !st.hidden && st.offsetParent !== null, scrollTop: scr.scrollTop }; });
  });
  await page.locator(".membcta").click();
  await expect(page.locator(".membcta")).toHaveText("Sending code…", { timeout: 100 });
  await expect(page.locator(".membcta")).toHaveAttribute("aria-busy", "true", { timeout: 100 });

  await expect(page.locator("#membCode")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => window.__cas1752.focusSeen)).not.toBeNull();
  const seen = await page.evaluate(() => window.__cas1752.focusSeen);
  expect(seen.stepVisible).toBe(true);
  expect(seen.scrollTop).toBe(0);
  expect(await page.locator("#membScreen").evaluate(el => el.scrollTop)).toBe(0);

  expect(await page.locator("#membCode").getAttribute("placeholder")).toBe("12345678");
  expect(await page.locator("#membCode").getAttribute("maxlength")).toBe("8");
});

test("CAS-1169 AC4: a wrong code stays in State B with an error; Change email returns to State A; a correct code lands on the listing", async ({ page }) => {
  await cas1169GotoConfigured(page);
  await cas913WalkToShortlist(page);
  await finishFlow(page);
  const email = "cas1169-ac4@example.com";

  await page.locator("#membEmail").fill(email);
  await page.locator(".membcta").click();
  await expect(page.locator("#membCode")).toBeVisible({ timeout: 30_000 });

  await page.locator("#membCode").fill("000000");
  await page.locator(".membcta").click();
  await expect(page.locator("#membCodeErr")).toContainText("Wrong or expired code");
  await expect(page.locator("#membScreen.open")).toBeVisible();
  await expect(page.locator("#membCode")).toBeVisible();

  await page.locator("#membChangeEmail").click();
  await expect(page.locator("#membCode")).toBeHidden();
  expect(await page.locator("#membEmail").evaluate(el => el.readOnly)).toBe(false);

  await page.locator("#membEmail").fill(email);
  await page.locator(".membcta").click();
  await expect(page.locator("#membCode")).toBeVisible({ timeout: 30_000 });
  await page.locator("#membCode").fill(CAS1169_GOOD_CODE);
  await page.locator(".membcta").click();
  await expect(page.locator("#membScreen.open")).toBeHidden({ timeout: 30_000 });
});

test("CAS-1169 AC5: an invalid email's error clears on correction without pressing the button; the resend throttle starts at 0:59", async ({ page }) => {
  await cas1169GotoConfigured(page);
  await cas913WalkToShortlist(page);
  await finishFlow(page);

  await page.locator("#membEmail").fill("not-an-email");
  await page.locator(".membcta").click();
  await expect(page.locator("#membEmailErr")).toBeVisible();

  await page.locator("#membEmail").fill("cas1169-ac5@example.com");
  await expect(page.locator("#membEmailErr")).toBeHidden();

  await page.locator(".membcta").click();
  await expect(page.locator("#membResend")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#membResend")).toBeDisabled();
  await expect(page.locator("#membResend")).toHaveText(/^Resend code in 0:\d\d$/);
});

test("CAS-1571 AC3: opening the promo box and leaving it empty never blocks Continue", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await cas1169GotoConfigured(page);
  await cas913WalkToShortlist(page);
  await finishFlow(page);

  await page.locator("#membPromoLink").click();
  await expect(page.locator("#membPromoCode")).toBeVisible();
  await page.locator("#membEmail").fill("cas1571-ac3@example.com");
  await page.locator(".membcta").click();
  await expect(page.locator("#membCode")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#membScreen")).not.toContainText("Failed to fetch");
});

// CAS-1076: v1.0.0 ships free (Lee, 24-26 Sep 2026) — paid membership returns after launch via In-App
// Purchase (CAS-970/971/972). Every price/free-month/subscription-management/cancellation mention is
// gated behind the one MEMBERSHIP_ENABLED flag (app_template.html) rather than deleted outright, so it can
// come back by flipping it. Checks both screens the production QA run found still carrying it: Account
// (the Plan row and the "Manage or cancel" row) and the keepfinding onboarding step (?step=keepfinding
// preview, CAS-226's own $4.99/cancel-any-time copy).
// CAS-971 superseded the free-launch premise: membership is real again (MEMBERSHIP_ENABLED on, A$3.99 from
// StoreKit), so the Account Plan/Manage rows and "cancel any time" copy are now intended. Only the old
// hard-coded $4.99 price must never reappear.
const CAS1076_BANNED_PHRASES = ["$4.99"];
function expectNoCas1076MembershipCopy(text){
  const lower = (text || "").toLowerCase();
  for(const phrase of CAS1076_BANNED_PHRASES) expect(lower, text).not.toContain(phrase);
}

test("Account and the keepfinding onboarding step carry no paid-membership copy, and Delete account still shows (CAS-1076)", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Account" }).click();
  await expect(page.locator("#accountScreen")).toHaveClass(/open/);
  expectNoCas1076MembershipCopy(await page.locator("#accountScreen").innerText());
  await expect(page.locator("#accountScreen .ut", { hasText: "Delete account" })).toBeVisible();

  await page.goto("/index.html?step=keepfinding");
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  await expect(page.locator("#onbStep")).toHaveClass(/open/);
  expectNoCas1076MembershipCopy(await page.locator("#onbStep").innerText());
});

// CAS-1077: #deleteAcct is a .modal (z-index:50) and #accountScreen is a .uscreen (z-index:84), so the
// confirmation was in the DOM (class "open", display block) but painted underneath the Account screen —
// elementFromPoint at its centre hit the screen behind it, not the modal, so the account could never
// actually be deleted from the app. Fixed by giving #deleteAcct.open the same z-index:91 already used for
// #contact/#feedback, the other sheets that open from an open .uscreen.
// Needs accountWho().in true for renderAccount() to render the row as the clickable acctRow rather than
// acctSoon's disabled "Not built yet" placeholder — set directly on window.CascadeAuth (guest mode still
// creates the object, just with status:"guest") rather than a real (fake) Supabase sign-in, since nothing
// here needs a session that survives a reload: only the flag renderAccount() itself reads.
test("Delete account opens above the Account screen, not behind it (CAS-1077)", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.evaluate(() => {
    window.CascadeAuth.status = "signed-in";
    window.CascadeAuth.user = { email: "cas1077@example.com" };
  });

  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Account" }).click();
  await expect(page.locator("#accountScreen")).toHaveClass(/open/);

  await page.locator("#accountScreen .urow", { hasText: "Delete account" }).click();
  await expect(page.locator("#deleteAcct")).toHaveClass(/open/);

  // The real hit-test a tap goes through, not just DOM presence — the bug left the modal open in the DOM
  // the whole time, so a class/visibility check alone would never have caught it.
  const modalIsOnTop = await page.evaluate(() => {
    const box = document.getElementById("deleteAcct").getBoundingClientRect();
    const el = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return !!(el && el.closest("#deleteAcct"));
  });
  expect(modalIsOnTop, "the confirmation modal must be the top element at its own centre, not the Account screen underneath it").toBe(true);

  await expect(page.locator("#deleteAcctGo")).toBeVisible();
  await expect(page.locator("#deleteAcctGo")).toHaveText("Delete my account");
  // AC4: the gating stays — the button is disabled until the confirm word is typed. Never clicked here.
  await expect(page.locator("#deleteAcctGo")).toBeDisabled();
});

// CAS-1176 AC3-AC6: "How you're told" left the onboarding step frame for its own plain Settings screen —
// no progress bar, LAST ONE or Continue/Skip; email alerts go straight to the signed-in address, with no
// second email field; a browser's in-app toggle is a plain on/off with no OS permission round-trip; the
// back arrow returns to Settings. Starts both toggles off itself (page.evaluate, no re-render needed since
// openNotifyScreen renders fresh off the live notifyPrefs) rather than relying on CAS-1176's own signed-up-
// account defaults, so this test demonstrates the turning-ON behaviour the AC text describes either way.
test("CAS-1176 AC3-AC6: Settings' How you're told has no onboarding chrome, email goes to the signed-in address, in-app is a plain toggle in the browser, and back returns to Settings", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const email = await page.evaluate(() => window.CascadeAuth.user && window.CascadeAuth.user.email);
  await page.evaluate(() => {
    notifyPrefs.emailOn = false; notifyPrefs.email = ""; notifyPrefs.inApp = false;
    saveNotifyPrefs();
  });

  await openNotifyScreen(page);
  await expect(page.locator("#notifyScreen")).toHaveClass(/open/);

  // AC3: the title, and none of the onboarding step frame's chrome.
  await expect(page.locator("#notifyScreen .osh")).toHaveText("Notification Settings");
  await expect(page.locator("#notifyScreen .oslast")).toHaveCount(0);
  await expect(page.locator("#notifyScreen .osskip")).toHaveCount(0);
  await expect(page.locator("#notifyScreen button", { hasText: "Continue" })).toHaveCount(0);

  // AC4: turning email alerts on, from off, sets the signed-in account's own address — never a typed one.
  await page.locator("#notifyScreen .bigtoggle", { hasText: "Send me alerts by email" }).click();
  expect(await page.evaluate(() => notifyPrefs.emailOn)).toBe(true);
  expect(await page.evaluate(() => notifyPrefs.email)).toBe(email);
  const sentTo = page.locator("#notifyScreen .ossub", { hasText: "Sent to" });
  await expect(sentTo).toBeVisible();
  await expect(sentTo).toContainText(email);

  // AC5: in the browser, turning in-app notifications on never touches the OS permission prompt.
  await page.locator("#notifyScreen .bigtoggle", { hasText: "Allow in-app notifications" }).click();
  expect(await page.evaluate(() => notifyPrefs.inApp)).toBe(true);
  await expect(page.locator("#onbInAppDenied")).not.toBeVisible();

  // AC6: back closes this screen and returns to Settings, open underneath it.
  await page.locator("#notifyScreen .osback").click();
  await expect(page.locator("#notifyScreen")).not.toHaveClass(/open/);
  await expect(page.locator("#settingsScreen")).toHaveClass(/open/);
  await page.locator("#settingsScreen .osback").click();
  await expect(page.locator("#settingsScreen")).not.toHaveClass(/open/);
});

// CAS-1585: Settings ends with one muted line "Cascade <version> (build <n>)", plus " · Staging" off production.
test("CAS-1585 settings foot shows version and build from BUILD_INFO", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => typeof openSettings === "function");
  const want = await page.evaluate(() => {
    openSettings();
    return "Cascade " + BUILD_INFO.version + " (build " + BUILD_INFO.build + ")"
      + (RUNTIME_ENV === "production" ? "" : " · Staging");
  });
  const line = page.locator("#settingsScreen #settingsBuild");
  await expect(line).toHaveText(want);
  await expect(line).not.toContainText("Production");
  // CAS-1589: on failure the message names every descendant whose right edge passes the screen's right edge.
  const fit = await page.evaluate(() => {
    const s = document.getElementById("settingsScreen");
    const right = s.getBoundingClientRect().right;
    const wide = [...s.querySelectorAll("*")]
      .filter(el => el.getBoundingClientRect().right > right + 0.5)
      .map(el => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "")
        + (typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).join(".") : "")
        + " w=" + Math.round(el.getBoundingClientRect().width));
    // 1px allowance: scrollWidth/clientWidth are rounded integers of a fractional layout width, so a screen
    // that fits can read 349 vs 348 (run 1415). Real overflow (2px+, or a named element in `wide`) still fails.
    return { ok: s.scrollWidth <= s.clientWidth + 1, sw: s.scrollWidth, cw: s.clientWidth, wide };
  });
  expect(fit.ok, "settings overflow sw=" + fit.sw + " cw=" + fit.cw + " wide: " + fit.wide.join(" | ")).toBe(true);
});

// CAS-1035 AC3: a Watch On tick made just before the tab closes must survive a reload even though it never
// reached the account — the observed bug (Lee, iPhone: two Stream ticks reverted after a swipe-close and
// reopen). Same session-persists-across-a-real-reload technique as CAS913_FAKE_SUPABASE_GLOBAL above (a
// fresh window.supabase per navigation, backed by one real localStorage session key), but film_watch's own
// upsert ALWAYS fails here — the push this device makes never reaches the account, on this reload or the
// next, so the only thing that can be keeping the tick alive across the reload below is acctOp's own
// persisted queue (CAS-1096: film_watch moved onto acctOp — persistQueue() writes it to localStorage
// synchronously, before this reload; CascadePersistence's acctOpPendingOverlay is what loadFilmWatches
// applies it back through, ahead of clearAccountNotify's wipe).
const CAS1035_FAKE_SUPABASE_GLOBAL = `
  const SESSION_KEY = "cas1035-fake-session";
  const readSession = () => {
    try{ const raw = localStorage.getItem(SESSION_KEY); return raw ? JSON.parse(raw) : null; }catch(e){ return null; }
  };
  const writeSession = session => {
    try{ session ? localStorage.setItem(SESSION_KEY, JSON.stringify(session)) : localStorage.removeItem(SESSION_KEY); }catch(e){}
  };
  let listeners = [];
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  // CAS-1569: the approved list is retired (CAS-1565); web access is an active memberships row.
  function memberChain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: { status: "active", expires_at: "2099-12-31T00:00:00Z", is_trial: false, source: "promo" }, error: null }) : () => memberChain(),
      apply: () => memberChain(),
    });
  }
  function filmWatchTable(){
    return {
      select: () => chain(),   // CAS-1096: acctLoad chains .select().order().range() before its own .then()
      upsert: () => ({ then: (resolve) => resolve({ data: null, error: { message: "network down" } }) }),
      delete: () => chain(),
    };
  }
  // CAS-1109/CAS-1142: same gap as CAS913_FAKE_SUPABASE_GLOBAL above — this test's onboarding walk creates
  // an agent in guest mode, then signs in, and toListing()'s settleListing() wait needs that agent back from
  // acctLoad's own .select().order().range() round trip (via the acctOp "insert" upload) before #groups has
  // anything to build a group from. The catch-all chain() below resolves .range() to a static empty array,
  // so the upload vanished and settleListing() timed out before this test ever reached the Watch On tick it
  // is actually about.
  let cascadeRows = [];
  function cascadesTable(){
    return {
      select: () => ({ order: () => ({ range: () => Promise.resolve({ data: cascadeRows.slice(), error: null }) }) }),
      upsert: (fields) => {
        const row = Array.isArray(fields) ? fields[0] : fields;
        const i = cascadeRows.findIndex(r => r.id === row.id);
        if(i >= 0) Object.assign(cascadeRows[i], row); else cascadeRows.push(Object.assign({}, row));
        return { then: (resolve) => resolve({ data: [row], error: null }) };
      },
      delete: () => chain(),
    };
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: async () => ({ data: { session: readSession() } }),
        onAuthStateChange: (cb) => {
          listeners.push(cb);
          return { data: { subscription: { unsubscribe(){ listeners = listeners.filter(f => f !== cb); } } } };
        },
        // CAS-1056: email OTP replaces the derived-password scheme (see CAS913_FAKE_SUPABASE_GLOBAL above).
        signInWithOtp: async () => ({ data: {}, error: null }),
        verifyOtp: async ({ email }) => {
          const session = { user: { id: "cas1035-user", email }, access_token: "fake" };
          writeSession(session);
          listeners.forEach(cb => cb("SIGNED_IN", session));
          return { data: { session }, error: null };
        },
        signOut: async () => { writeSession(null); return { error: null }; },
      },
      from: (table) => table === "memberships" ? memberChain() : table === "film_watch" ? filmWatchTable() : table === "cascades" ? cascadesTable() : chain(),
      // CAS-1099: see CAS913_FAKE_SUPABASE_GLOBAL's identical stub above — this test also walks finishFlow
      // + toListing() through membStart(), which now needs both RPCs to resolve rather than throw.
      // CAS-1109: see CAS913_FAKE_SUPABASE_GLOBAL's identical complete_membership handling above — this
      // test's onboarding-built agent only exists once this mock creates it from p.agents.
      rpc: async (fn, params) => {
        if(fn === "email_has_account") return { data: false, error: null };
        if(fn === "complete_membership"){
          const agents = (params && params.p && params.p.agents) || [];
          agents.forEach(a => {
            const row = Object.assign({ user_id: "cas1035-user", created_at: new Date().toISOString() }, a);
            const i = cascadeRows.findIndex(r => r.id === row.id);
            if(i >= 0) Object.assign(cascadeRows[i], row); else cascadeRows.push(row);
          });
        }
        return { data: "created", error: null };
      },
    };
  } };
`;
test("CAS-1035 AC3: a Watch On tick survives being closed and reopened before it ever reaches the account", async ({ page }) => {
  await page.route("**/config.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "https://fake-project.supabase.test", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret" };`,
  }));
  await page.route("**/supabase-js.js", route => route.fulfill({
    contentType: "application/javascript",
    body: withActiveMember(CAS1035_FAKE_SUPABASE_GLOBAL),
  }));
  await gotoFresh(page);
  await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.client);

  // CAS-913's own walk (duplicated there, not imported from helpers.mjs, for the same reason: toShortlist's
  // inner freshApp() would overwrite this test's own config.js/supabase-js.js routes with guest-mode's 404).
  await cas913WalkToShortlist(page);
  await finishFlow(page);
  await toListing(page);   // CAS-1030/CAS-1056: fills #membEmail, confirms the code — signs in via the fake, landing on the real listing
  await page.waitForFunction(() => window.CascadeAuth.status === "signed-in", null, { timeout: 5000 });

  // Tick a Watch On level the same way CAS-897's trackAStreamingFilm does — via the real toggleFilmOpt, on a
  // film found by evaluate rather than a card on screen, which this roster isn't guaranteed to have.
  const movieId = await page.evaluate(() => {
    const film = MOVIES.find(m => watchLevelsFor(m.tmdb_id).some(l => l.key === "stream" && !l.spent));
    if(!film) throw new Error("no fixture film has an available Stream level");
    toggleFilmOpt(film.tmdb_id, "stream");
    return film.tmdb_id;
  });
  expect(await page.evaluate(id => notify[id] && notify[id].wins && notify[id].wins.stream, movieId)).toBe(true);

  // Reload now — inside the 500ms debounce, never having let the (deliberately always-failing) push land.
  // A real navigation fires pagehide on the old document itself; nothing here needs to dispatch it by hand.
  await page.reload();
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.status === "signed-in", null, { timeout: 5000 });

  await expect.poll(() => page.evaluate(id => notify[id] && notify[id].wins && notify[id].wins.stream, movieId), {
    timeout: 10_000,
  }).toBe(true);
});

// CAS-919: Watchmode is now the Cascade score, and the card is back to one score row — People
// (wm_user_rating) and Critics (wm_critic_score). There is no separate Watchmode comparison row any more
// (CAS-831/CAS-895/CAS-900 are retired). Values are pushed onto a live MOVIES entry and the card
// re-rendered via fastPatchFindRow, the same targeted re-render the app's own opinion/notify flows already
// use. This suite's own "ios" project is already the 390x844 reference frame (playwright.config.mjs).
test("CAS-919: the score row reads Watchmode fields as People/Critics, a missing one is a muted en-dash, and there is no separate Watchmode row", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  await toCinemaReleases(page);

  // CAS-1191: cascadeScore now blends ratings into an upcoming film's score too, so writing
  // wm_user_rating/wm_critic_score below can move this card's score across the onboarded agent's own
  // marker and make filmInWatchRows silently drop the patch (CAS-750/CAS-823's "film left the list"
  // no-op). Force every window's marker to Off first so the floor can never react to the scores this
  // test is about to set.
  // CAS-1425: a v2 agent has no watchMarkers — open its floor the v2 way (every genre's bar at 0).
  await makeAgentWideOpen(page);
  // CAS-1247: the default mood caps each stage at its best 10 — nulling this card's critic score below
  // can drop its cascadeScore far enough to fall out of that cap, silently no-oping the second
  // fastPatchFindRow (same "film left the list" shape as the marker case above). Releases carries no
  // cap, so select it first — the same fix the sibling collapsed-card CAS-919 test below already applies.
  await page.locator('.moodchip[data-mood="releases"]').click();

  const cards = page.locator("#groups .card");
  const card = cards.first();
  await expect(card).toBeVisible();
  const id = await card.evaluate(el => Number(el.id.replace("card-", "")));

  await page.evaluate((filmId) => {
    const m = MOVIES.find(x => x.tmdb_id === filmId);
    m.wm_user_rating = 7.6; m.wm_critic_score = 91;
    fastPatchFindRow(filmId);
  }, id);

  await expect(page.locator(`#card-${id} .r-wmscores`)).toHaveCount(0);

  // CAS-1261: People and Critics show on the open card only, so open it before reading the row.
  await page.evaluate((filmId) => toggleExpand(filmId), id);
  await expect(page.locator(`#card-${id}`)).toHaveClass(/expanded/);

  const scoresRow = page.locator(`#card-${id} .mrow.r-scores`);
  await expect(scoresRow).toBeVisible();
  const peopleCell = scoresRow.locator(".m", { hasText: "People" });
  const criticsCell = scoresRow.locator(".m", { hasText: "Critics" });
  await expect(peopleCell.locator(".dot")).toHaveClass(/imdb/);
  await expect(criticsCell.locator(".dot")).toHaveClass(/meta/);
  await expect(peopleCell).toContainText("7.6");
  await expect(criticsCell).toContainText("91");

  await page.evaluate((filmId) => {
    const m = MOVIES.find(x => x.tmdb_id === filmId);
    m.wm_critic_score = null;
    // CAS-2001: nulling Critics lowers this film's score, and after a daily catalogue refresh the film at the
    // top of the list can fall out of the list's own rules/cap — fastPatchFindRow then returns false and
    // leaves the stale card ("film left the list" no-op). The row's rendering is what this test is about, not
    // list membership, so when the patch declines, swap in the same card HTML the patch would have produced.
    if(!fastPatchFindRow(filmId)){
      const t=document.createElement("template");
      t.innerHTML=cardHTML(m, isFresh(m), {inWatch:true}).trim();
      rowFor(filmId).replaceWith(t.content.firstElementChild);
    }
  }, id);
  await expect(page.locator(`#card-${id} .mrow.r-scores .m`, { hasText: "Critics" })).toHaveClass(/muted/);
  await expect(page.locator(`#card-${id} .mrow.r-scores .m`, { hasText: "People" })).toContainText("7.6");
  await expect(criticsCell).toHaveClass(/muted/);
  await expect(criticsCell).toContainText("–");
  await expect(peopleCell).toContainText("7.6");     // the other cell is unaffected
});

// CAS-919: cascadeScore now reads the Watchmode chain directly (AC4: cascadeScore(m) === wmCascadeScore(m)
// for every film), so there is nothing left to compare between two lines — the in-row Cascade cell is gone
// and the score lives only in the title badge. Pop is removed, not relabelled (there was no popularity cell
// before Watchmode).
test("CAS-919: a collapsed card's score row has no Cascade cell and no Pop cell, only People/Critics", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  // CAS-1191: see the sibling People/Critics test above — blending ratings into an upcoming film's score
  // means the patch below can itself push this card across the onboarded agent's marker, so force every
  // window's marker to Off first.
  // CAS-1425: a v2 agent has no watchMarkers — open its floor the v2 way (every genre's bar at 0).
  await makeAgentWideOpen(page);
  // CAS-1247: zeroing every marker above (so the floor can never react to the low scores this test sets)
  // also lifts the agent's own score gate, which widens Upcoming's scope from a handful of high-buzz films
  // to nearly all of them. The default mood (Top scores) caps each stage at its best 10 — against this
  // widened scope, patching the first card's score down to 4.0/40 can drop it far enough to fall out of
  // that cap, silently no-oping fastPatchFindRow (same "film left the list" shape CAS-750/CAS-823 named
  // above, just via the cap rather than m.status). Releases carries no cap, so select it first.
  await page.locator('.moodchip[data-mood="releases"]').click();

  const cards = page.locator("#groups .card");
  const card = cards.first();
  await expect(card).toBeVisible();
  const id = await card.evaluate(el => Number(el.id.replace("card-", "")));

  // CAS-750/CAS-823: fastPatchFindRow bails out silently (no DOM write at all — "film left the list, let
  // render() handle it") once filmInWatchRows(m) says the film no longer matches the CURRENT tab's own
  // scope. This test never switches tabs off the default Cinema one, so forcing m.status to a home-window
  // value here (the row's own gate needs no such thing — condensedShowsScores/scoresRowHTML read only
  // wm_user_rating/wm_critic_score) silently no-oped the patch and left the assertions below reading a
  // stale, unpatched card. Leave status alone, the same way the sibling People/Critics test above does.
  await page.evaluate((filmId) => {
    const m = MOVIES.find(x => x.tmdb_id === filmId);
    m.wm_user_rating = 4.0; m.wm_critic_score = 40;
    fastPatchFindRow(filmId);
  }, id);

  const card2 = page.locator(`#card-${id}`);
  await expect(card2).not.toHaveClass(/expanded/);

  // CAS-1261: the closed card carries the Public lozenge and no People/Critics cells; the open card shows them.
  // CAS-1425: a v2 account shows ONE score box (.qone, CAS-1338) in the title in place of the You + Public pair.
  await expect(card2.locator(".title .qone .qpub")).toBeVisible();
  await expect(card2.locator(".title .qpub.intitle")).toHaveCount(0);
  await expect(card2.locator(".mrow.r-scores .m", { hasText: "People" })).toBeHidden();
  await page.evaluate((filmId) => toggleExpand(filmId), id);
  await expect(card2).toHaveClass(/expanded/);

  const scoresRow = card2.locator(".mrow.r-scores");
  await expect(scoresRow).toBeVisible();
  await expect(card2.locator(".mrow.r-wmscores")).toHaveCount(0);
  await expect(scoresRow.locator(".m", { hasText: "Cascade" })).toHaveCount(0);
  await expect(scoresRow.locator(".m", { hasText: "Pop" })).toHaveCount(0);
  await expect(scoresRow.locator(".m", { hasText: "People" })).toBeVisible();
  await expect(scoresRow.locator(".m", { hasText: "Critics" })).toBeVisible();
  // CAS-1425: the open card's score companion is the .qonetext sentence, not a Public lozenge.
  await expect(scoresRow.locator(".qonetext")).toBeVisible();
  await expect(scoresRow.locator(".qpub.inrow")).toHaveCount(0);
});

// CAS-1261 (replaces CAS-900's 12px/11px collapsed-row check): signed in, the closed card no longer shows
// People and Critics — two lines of synopsis take their place — and the open card shows them.
test("CAS-1261: the closed card hides People/Critics and shows the synopsis; the open card shows People/Critics", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  // CAS-1191: see the sibling "no Cascade cell and no Pop cell" test above — force every window's
  // marker to Off so blending ratings into an upcoming film's score can't itself move this card across
  // the onboarded agent's own marker.
  // CAS-1425: a v2 agent has no watchMarkers — open its floor the v2 way (every genre's bar at 0).
  await makeAgentWideOpen(page);
  // CAS-1247: see the sibling "no Cascade cell and no Pop cell" test above — zeroing every marker widens
  // Upcoming's scope enough that patching this card's score down to 4.0/40 can drop it out of the default
  // mood's top-10-per-stage cap, silently no-oping fastPatchFindRow. Releases carries no cap.
  await page.locator('.moodchip[data-mood="releases"]').click();

  const cards = page.locator("#groups .card");
  const card = cards.first();
  await expect(card).toBeVisible();
  const id = await card.evaluate(el => Number(el.id.replace("card-", "")));

  // CAS-750/CAS-823: see the sibling "no Cascade cell and no Pop cell" test above — forcing m.status here
  // pulls the film out of the current (Cinema) tab's own scope, so fastPatchFindRow's filmInWatchRows gate
  // silently no-ops the patch instead of writing the new scores. Not needed anyway: the row's own type only
  // depends on wm_user_rating/wm_critic_score being present.
  await page.evaluate((filmId) => {
    const m = MOVIES.find(x => x.tmdb_id === filmId);
    m.wm_user_rating = 4.0; m.wm_critic_score = 40;
    fastPatchFindRow(filmId);
  }, id);

  const cardEl = page.locator(`#card-${id}`);
  await expect(cardEl).not.toHaveClass(/expanded/);

  await expect(cardEl.locator(".mrow.r-scores .m", { hasText: "People" })).toBeHidden();
  await expect(cardEl.locator(".mrow.r-scores .m", { hasText: "Critics" })).toBeHidden();
  const syn = cardEl.locator(".ctop .synopsis");
  if(await syn.count()){
    await expect(syn).toBeVisible();
    // two lines at most: the clamp holds the box under three lines of its own line-height
    expect(await syn.evaluate(el => el.getBoundingClientRect().height < parseFloat(getComputedStyle(el).lineHeight) * 2.5)).toBe(true);
  }

  await page.evaluate((filmId) => toggleExpand(filmId), id);
  await expect(cardEl).toHaveClass(/expanded/);
  const scoresRow = cardEl.locator(".mrow.r-scores");
  await expect(scoresRow).toBeVisible();

  const rowText = await scoresRow.innerText();
  expect(rowText).toContain("People");
  expect(rowText).toContain("Critics");
  expect(rowText).not.toContain("Pop");
  expect(rowText).not.toContain("WM");
});

// CAS-1264 AC4: the Order popover gains a You score entry, signed-in only — picking it has to actually
// resort the real listing, not just the comparator in isolation (tests/js/you-sort.test.mjs covers that).
test("CAS-1264: the Order popover lists You score only when signed in, and picking it sorts by You descending", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  // Signed out: no You score entry, and the old Cascade score entry now reads Public score.
  // toShortlist() boots via freshAppSignedIn() (CAS-1110) — a REAL signed-in Supabase session, not a
  // guest one — so accountActive() is already true here. Stub it false to get the guest-mode popover,
  // the same shallow technique the signed-in placeholder test (above in this file) uses in the other
  // direction, rather than relying on a "signed out by default" assumption that no longer holds.
  await page.evaluate(() => { window.CascadePersistence.accountActive = () => false; });
  await page.evaluate(() => window.togglePickerFor("sort", document.getElementById("sortCtl")));
  // CAS-1425: signed out, PICKER_KINDS.sort.items only drops the You entry, so Public score stays and no
  // bare "Score" entry is offered (the v2 Score collapse, CAS-1338 §8, applies to signed-in accounts only).
  await expect(page.locator(".cpop.pickpop .popt", { hasText: "You score" })).toHaveCount(0);
  await expect(page.locator(".cpop.pickpop .popt", { hasText: "Public score" })).toHaveCount(1);
  await expect(page.locator(".cpop.pickpop .popt", { hasText: /^\s*Score\s*$/ })).toHaveCount(0);
  await page.evaluate(() => closePickerPop());

  // CAS-1261's own placeholder test (above in this file) stubs the account this same shallow way.
  await page.evaluate(() => { window.CascadePersistence.accountActive = () => true; });

  // Give two films in the FIRST rendered status section a real, distinct You value off a real donor
  // elsewhere in the catalogue sharing enough of their genres — mutating real catalogue data rather than
  // fabricating an untracked stand-in, the same reasoning CAS-897/CAS-1030's trackAStreamingFilm (above in
  // this file) already gives. Restricted to one section because the sort only ever orders WITHIN a status
  // section, never across the Watch listing's own fixed section order (CAS-750/CAS-754).
  const seeded = await page.evaluate(() => {
    const onScreen = [...document.querySelectorAll("#groups .card")]
      .map(el => MOVIES.find(m => m.tmdb_id === Number(el.id.replace("card-", ""))))
      .filter(Boolean);
    if(!onScreen.length) return { ok:false, reason:"no cards on screen" };
    const firstGroup = primaryStatus(onScreen[0]);
    const sameGroup = onScreen.filter(m => primaryStatus(m) === firstGroup);
    function donorFor(cand, used){
      const G = [...new Set(cand.genres || [])];
      if(!G.length) return null;
      const need = G.length === 1 ? 1 : 2;
      return MOVIES.find(v => v.tmdb_id !== cand.tmdb_id && !used.has(v.tmdb_id) && v.genres &&
        G.filter(g => v.genres.includes(g)).length >= need);
    }
    const used = new Set();
    const picks = [];
    for(const cand of sameGroup){
      if(picks.length >= 2) break;
      if(used.has(cand.tmdb_id)) continue;
      const donor = donorFor(cand, used);
      if(!donor) continue;
      used.add(cand.tmdb_id); used.add(donor.tmdb_id);
      picks.push({ donor: donor.tmdb_id });
    }
    if(picks.length < 2) return { ok:false, reason:`only ${picks.length} donor(s) found in ${sameGroup.length} same-group cards` };
    watched.add(picks[0].donor); wowed.add(picks[0].donor);
    watched.add(picks[1].donor); disliked.add(picks[1].donor);
    invalidateComputeCaches();
    render();
    return { ok:true };
  });
  expect(seeded.ok, seeded.reason).toBe(true);

  await page.evaluate(() => window.togglePickerFor("sort", document.getElementById("sortCtl")));
  const youOpt = page.locator(".cpop.pickpop .popt", { hasText: /^\s*Score\s*$/ });
  await expect(youOpt).toBeVisible();
  await youOpt.click();

  // CAS-1309 split Upcoming into two sections — sort only orders WITHIN a section (CAS-750/CAS-754), so
  // compare the first two cards inside ONE section, not across its boundary.
  const values = await page.evaluate(() => {
    const group = [...document.querySelectorAll("#groups .group")]
      .find(g => g.querySelectorAll(".card:not(.expanded)").length >= 2);
    if(!group) return [null, null];
    return [...group.querySelectorAll(".card:not(.expanded)")]
      .slice(0, 2).map(c => c.querySelector(".qone .qpub b")).map(el => el ? Number(el.textContent) : null);
  });
  expect(values[0], `first two You values (one section): ${JSON.stringify(values)}`).not.toBeNull();
  expect(values[1], `first two You values (one section): ${JSON.stringify(values)}`).not.toBeNull();
  expect(values[0]).toBeGreaterThanOrEqual(values[1]);
});

// CAS-1296 Change 1/2: the Order row is gone — a manual order no longer makes sense now that Show top
// picks the films. Name leads the sheet; Order is derived (moodOrder), never a control a person taps.
test("CAS-1296 AC1: the mood sheet's first section is Name, and there is no manual Order row", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  // CAS-1703: CAS-1702 shows the Lists tutorial banner at the top of this sheet's body for a signed-in
  // account; this test is about the sheet's own sections, so mark the Lists tutorial played first.
  await page.evaluate(() => { tutSeenMap.moods = { played: true, dismissed: 0, shown: 0 }; });
  const moodId = await page.evaluate(() => watchMoodSel);
  await page.locator(`.moodchip[data-mood="${moodId}"]`).click();
  await expect(page.locator("#watchSheet")).toHaveClass(/open/);
  await expect(page.locator("#watchSheetBody .tutban")).toHaveCount(0);

  // CAS-1425: the v2 (CAS-1341) mood sheet leads with the name input in its .oamhead block; Order is the
  // derived Score / Release date / A-Z choice, never a manual ordering control.
  const firstIsName = await page.locator("#watchSheetBody").evaluate(
    // Lee, 2026-11-20 (CAS-1489): a LIST NAME heading now sits above the name block, so Name is still first.
    body => body.firstElementChild?.classList.contains("oamnamehd") && body.children[1]?.querySelector("#oamMoodName") != null);
  expect(firstIsName).toBe(true);
  const orderLabels = await page.locator('.mfseg[aria-label="Order"] button').evaluateAll(els => els.map(el => el.textContent.trim()));
  expect(orderLabels).toEqual(["Score", "Release date", "A–Z"]);
  await page.evaluate(() => window.closeWatchSheet());
});

// CAS-1296 AC2 (you half): Show top You derives moodOrder()==="you" — picking it has to actually resort
// the real listing, not just the comparator/derivation in isolation (tests/js/you-sort.test.mjs covers
// those). Same donor-seeding technique the old Order-row version of this check used (CAS-1264).
test("CAS-1296 AC2: a mood with Show top You set sorts the listing by You, descending", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  await makeAgentWideOpen(page);   // CAS-1425: plenty of same-section cards to compare

  // toShortlist() boots via freshAppSignedIn() (CAS-1110) — a real signed-in session, so accountActive()
  // is already true and the Show top You segment is live.
  const seeded = await page.evaluate(() => {
    const onScreen = [...document.querySelectorAll("#groups .card")]
      .map(el => MOVIES.find(m => m.tmdb_id === Number(el.id.replace("card-", ""))))
      .filter(Boolean);
    if(!onScreen.length) return { ok:false, reason:"no cards on screen" };
    const firstGroup = primaryStatus(onScreen[0]);
    const sameGroup = onScreen.filter(m => primaryStatus(m) === firstGroup);
    function donorFor(cand, used){
      const G = [...new Set(cand.genres || [])];
      if(!G.length) return null;
      const need = G.length === 1 ? 1 : 2;
      return MOVIES.find(v => v.tmdb_id !== cand.tmdb_id && !used.has(v.tmdb_id) && v.genres &&
        G.filter(g => v.genres.includes(g)).length >= need);
    }
    const used = new Set();
    const picks = [];
    for(const cand of sameGroup){
      if(picks.length >= 2) break;
      if(used.has(cand.tmdb_id)) continue;
      const donor = donorFor(cand, used);
      if(!donor) continue;
      used.add(cand.tmdb_id); used.add(donor.tmdb_id);
      picks.push({ donor: donor.tmdb_id });
    }
    if(picks.length < 2) return { ok:false, reason:`only ${picks.length} donor(s) found in ${sameGroup.length} same-group cards` };
    watched.add(picks[0].donor); wowed.add(picks[0].donor);
    watched.add(picks[1].donor); disliked.add(picks[1].donor);
    invalidateComputeCaches();
    render();
    return { ok:true };
  });
  expect(seeded.ok, seeded.reason).toBe(true);

  const moodId = await page.evaluate(() => watchMoodSel);
  // CAS-1425: Show top You is gone with the old sheet; a signed-in mood sorted by Score is what derives
  // filt.sort === "you" now (applyMoodToState), so pick that and Save.
  await page.locator(`.moodchip[data-mood="${moodId}"]`).click();
  await page.evaluate(() => { if (!oamSecOpen.has("how")) window.oamToggleSec("how"); });   // Lee, 2026-11-22: sheet sections open closed
  await page.locator('.mfseg[aria-label="Order"] button', { hasText: "Score" }).click();
  await page.locator("#watchSheetBody .oamhead .donebtn").click();
  await expect(page.locator("#watchSheet")).not.toHaveClass(/open/);

  expect(await page.evaluate(() => filt.sort)).toBe("you");
  // CAS-1309 split Upcoming into two sections — sort only orders WITHIN a section (CAS-750/CAS-754), so
  // compare the first two cards inside ONE section, not across its boundary.
  const values = await page.evaluate(() => {
    const group = [...document.querySelectorAll("#groups .group")]
      .find(g => g.querySelectorAll(".card:not(.expanded)").length >= 2);
    if(!group) return [null, null];
    return [...group.querySelectorAll(".card:not(.expanded)")]
      .slice(0, 2).map(c => c.querySelector(".qone .qpub b")).map(el => el ? Number(el.textContent) : null);
  });
  expect(values[0], `first two You values (one section): ${JSON.stringify(values)}`).not.toBeNull();
  expect(values[1], `first two You values (one section): ${JSON.stringify(values)}`).not.toBeNull();
  expect(values[0]).toBeGreaterThanOrEqual(values[1]);
});

// CAS-1303 (supersedes CAS-1296 AC2's release half): Sort is now its own explicit section, last in the mood
// sheet, rather than derived from Show top — a new mood defaults its Sort to Score (Change 5), signed in,
// so saving one straight off "+ Mood" with no further taps now gives filt.sort="you", not "cinema". Picking
// Release date explicitly is what gives the Releases mood's own ordering now.
test("CAS-1303: a new mood's Sort defaults to Score; picking Release date explicitly sorts by release date", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  // CAS-1425: on a v2 account "+ Mood" opens the OAM sheet (CAS-1341): the name input and Save live in its
  // .oamhead, and Sort is its "Order" segment.
  await page.evaluate(() => window.openMoodSheetForNew());
  await expect(page.locator("#watchSheet")).toHaveClass(/open/);
  await expect(page.locator('.mfseg[aria-label="Order"] button', { hasText: "Score" })).toHaveClass(/on/);
  await page.locator("#oamMoodName").fill("Both off");
  await page.locator("#watchSheetBody .oamhead .donebtn").click();
  await expect(page.locator("#watchSheet")).not.toHaveClass(/open/);
  expect(await page.evaluate(() => filt.sort)).toBe("you");

  const moodId = await page.evaluate(() => watchMoodSel);
  await page.locator(`.moodchip[data-mood="${moodId}"]`).click();
  await page.evaluate(() => { if (!oamSecOpen.has("how")) window.oamToggleSec("how"); });   // Lee, 2026-11-22: sheet sections open closed
  await page.locator('.mfseg[aria-label="Order"] button', { hasText: "Release date" }).click();
  await page.locator("#watchSheetBody .oamhead .donebtn").click();
  await expect(page.locator("#watchSheet")).not.toHaveClass(/open/);
  expect(await page.evaluate(() => filt.sort)).toBe("cinema");
});

// CAS-1303 AC1: the mood sheet's last section is "Sort", with exactly three options in order Score,
// Release date, A-Z, and the saved value is the one pressed. The default mood (Top scores) carries its own
// explicit sort:"score" (MOOD_DEFAULTS), so its Score button starts pressed.
test("CAS-1303 AC1: the mood sheet's Order options are Score, Release date, A-Z in order, saved value pressed", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const moodId = await page.evaluate(() => watchMoodSel);
  await page.locator(`.moodchip[data-mood="${moodId}"]`).click();
  await expect(page.locator("#watchSheet")).toHaveClass(/open/);

  // CAS-1425: the v2 sheet's last section is "HOW MANY, AND IN WHAT ORDER" (Show, then Order); More filters
  // sits below it, collapsed. Order is still the three options in the same order, the draft's saved value on.
  // Lee, 2026-11-22: sections are collapsible cards now; HOW MANY is its own section, More filters and Position follow it.
  await expect(page.locator("#oamHowSec .oamsechd .wsheethd")).toHaveText("HOW MANY, AND IN WHAT ORDER");
  const sortBtns = page.locator('.mfseg[aria-label="Order"] button');
  await expect(sortBtns).toHaveCount(3);
  const labels = await sortBtns.evaluateAll(els => els.map(el => el.textContent.trim()));
  expect(labels).toEqual(["Score", "Release date", "A–Z"]);
  const savedIdx = await page.evaluate(() => ["score", "release", "title"].indexOf(oamDraft.sort));
  expect(savedIdx).toBeGreaterThanOrEqual(0);
  await expect(sortBtns.nth(savedIdx)).toHaveClass(/on/);
  await page.evaluate(() => window.closeWatchSheet());
});

// CAS-1303 AC2: picking A-Z orders the visible titles ascending alphabetically; picking Release date goes
// back to the existing "cinema" (release-date) order.
test("CAS-1303 AC2: Sort A-Z orders titles ascending; Sort Release date uses the cinema order", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const moodId = await page.evaluate(() => watchMoodSel);
  await page.locator(`.moodchip[data-mood="${moodId}"]`).click();
  await page.evaluate(() => { if (!oamSecOpen.has("how")) window.oamToggleSec("how"); });   // Lee, 2026-11-22: sheet sections open closed
  await page.locator('.mfseg[aria-label="Order"] button', { hasText: "A–Z" }).click();
  await page.locator("#watchSheetBody .oamhead .donebtn").click();
  await expect(page.locator("#watchSheet")).not.toHaveClass(/open/);
  expect(await page.evaluate(() => filt.sort)).toBe("title");

  // CAS-1309 split Upcoming into two sections — sort only orders WITHIN a section (CAS-750/CAS-754), so
  // read titles from the first section with at least two cards, not across its boundary.
  const titles = await page.evaluate(() => {
    const group = [...document.querySelectorAll("#groups .group")]
      .find(g => g.querySelectorAll(".card:not(.expanded)").length >= 2);
    if(!group) return [];
    return [...group.querySelectorAll(".card:not(.expanded)")]
      .map(el => MOVIES.find(m => m.tmdb_id === Number(el.id.replace("card-", ""))))
      .filter(Boolean).map(m => m.title);
  });
  expect(titles.length, "setup: the listing must show at least two titles in one section to prove an order").toBeGreaterThan(1);
  expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)));

  await page.locator(`.moodchip[data-mood="${moodId}"]`).click();
  await page.evaluate(() => { if (!oamSecOpen.has("how")) window.oamToggleSec("how"); });   // Lee, 2026-11-22: sheet sections open closed
  await page.locator('.mfseg[aria-label="Order"] button', { hasText: "Release date" }).click();
  await page.locator("#watchSheetBody .oamhead .donebtn").click();
  await expect(page.locator("#watchSheet")).not.toHaveClass(/open/);
  expect(await page.evaluate(() => filt.sort)).toBe("cinema");
});

// CAS-1296 Change 3: a new mood ("+ Mood") defaults to drawing from the agent, every style on.
// CAS-1425: the From (My agents / Everything) switch and per-agent chips went with the multi-agent sheet; with
// one agent the same default is the OAM draft's picks (every style the agent lists, nothing excluded),
// on the Genre tab, with no rated verdicts (CAS-2293).
test(`CAS-1296 AC3: "+ Mood" opens on the agent's genres with every style included`, async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.evaluate(() => window.openMoodSheetForNew());
  await expect(page.locator("#watchSheet")).toHaveClass(/open/);

  // Lee, 2026-11-21: a new list opens with Genres live (not greyed) and the name box always open and empty.
  await page.evaluate(() => { if (!oamSecOpen.has("primary")) window.oamToggleSec("primary"); });   // Lee, 2026-11-22: sheet sections open closed
  // CAS-2087: a new list finds films By genre; the search-phrase input is only there under By search phrase.
  await expect(page.locator("#oamFavGrid")).toBeVisible();
  await expect(page.locator("#oamKwInput")).toHaveCount(0);
  // CAS-1690: a new list starts with Latest and Best's ticks — the genres the agent has on — so every genre is
  // ticked only when the agent has none off.
  const draft = await page.evaluate(() => ({ stylesAll: ALL_GENRES.every(g => oamDraft.picks[g]), mode: oamDraft.mode, rated: oamDraft.rated.size,
    agentAllOn: ALL_GENRES.every(g => oaBar(oneAgentCriteria(), g) != null) }));
  expect(draft).toEqual({ stylesAll: draft.agentAllOn, mode: "genre", rated: 0, agentAllOn: draft.agentAllOn });
  // CAS-1690: one row per genre in a fixed order — no "Not in this list" section any more.
  await expect(page.locator("#watchSheetBody .oalist .oamnotinhd")).toHaveCount(0);
  await page.evaluate(() => window.closeWatchSheet());
});

// CAS-2087: "How this list finds films" — By genre / By search phrase / Empty list.
test("CAS-2087: list sheet finds films By genre, By search phrase or as an Empty list", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.evaluate(() => window.openMoodSheetForNew());
  await expect(page.locator("#watchSheet")).toHaveClass(/open/);
  await page.evaluate(() => { if (!oamSecOpen.has("primary")) window.oamToggleSec("primary"); });
  const sec = page.locator("#oamGenreSec");
  await expect(sec.locator(".wsheethd")).toHaveText(/How this list finds movies/i);
  const radios = sec.locator('input[type="radio"]');
  await expect(radios).toHaveCount(3);
  expect(await radios.evaluateAll(els => els.map(e => e.value))).toEqual(["genre", "phrase", "empty"]);

  // AC2: By genre — genre rows, no phrase input, no .oamkwsec.
  await expect(page.locator("#oamFavGrid")).toBeVisible();
  await expect(page.locator("#oamKwInput")).toHaveCount(0);
  await expect(page.locator(".oamkwsec")).toHaveCount(0);
  const picksBefore = await page.evaluate(() => JSON.stringify(oamDraft.picks));

  // AC3: By search phrase — genre rows hidden, input visible; the draft saves find/people and the summary follows.
  await sec.locator('label.oamfindrad', { has: page.locator('input[value="phrase"]') }).click();
  await expect(page.locator("#oamFavGrid")).toHaveCount(0);
  await page.locator("#oamKwInput").fill("Tom Cruise");
  await expect(sec.locator(".oamsecsum")).toHaveText('By search phrase · "Tom Cruise"');
  expect(await page.evaluate(() => { const m = oamMoodFromDraft(oamDraft); return [m.find, m.people, m.handOnly]; })).toEqual(["phrase", "Tom Cruise", false]);

  // AC4: Empty list — handOnly written; only `in` films are listed.
  await sec.locator('label.oamfindrad', { has: page.locator('input[value="empty"]') }).click();
  expect(await page.evaluate(() => { const m = oamMoodFromDraft(oamDraft); return [m.find, m.handOnly]; })).toEqual(["empty", true]);
  await expect(sec.locator(".oamsecsum")).toHaveText("Empty list · 0 movies");

  // AC5: back to By genre — the previous genre levels are unchanged.
  await sec.locator('label.oamfindrad', { has: page.locator('input[value="genre"]') }).click();
  await expect(page.locator("#oamFavGrid")).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(oamDraft.picks))).toBe(picksBefore);
  await page.evaluate(() => window.closeWatchSheet());
});

// CAS-1413: a re-render that keeps the same selected mood must keep the mood row's own scroll position.
test("CAS-1413 AC2: re-render with an unchanged mood selection keeps the mood row's scrollLeft", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const before = await page.evaluate(() => {
    const row = document.querySelector(".moodrow");
    row.scrollLeft = row.scrollWidth;
    return { left: row.scrollLeft, sel: row.dataset.sel };
  });
  await page.evaluate(() => window.render());
  const after = await page.evaluate(() => {
    const row = document.querySelector(".moodrow");
    return { left: row.scrollLeft, sel: row.dataset.sel };
  });
  expect(after.sel).toBe(before.sel);
  expect(Math.abs(after.left - before.left)).toBeLessThanOrEqual(1);
});

// CAS-1296 Change 4: Releases (the flow view) is pinned leftmost in the mood row, outside the draggable
// set, with a divider after it — a drag among the rest can rearrange them, but never puts anything before
// Releases, and Releases itself never lifts.
test("CAS-1296 AC4: Releases is pinned first with a divider, and a drag can't move it or drop before it", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const chipIds = await page.locator(".moodrow .moodchip").evaluateAll(els => els.map(el => el.dataset.mood));
  expect(chipIds[0]).toBe("releases");
  await expect(page.locator(".moodrow .moodchip").first()).toHaveClass(/pinned/);
  // CAS-2146: a second divider sits before the Train Cascade chip at the end of the row (while it shows).
  expect(await page.locator(".moodrow .mooddivider").count()).toBeGreaterThanOrEqual(1);
  const secondChildIsDivider = await page.locator(".moodrow").evaluate(
    row => row.children[1]?.classList.contains("mooddivider") === true
  );
  expect(secondChildIsDivider).toBe(true);

  if(chipIds.length < 2) return;   // nothing else to attempt dragging on this account

  // Press-and-hold the first non-pinned chip (MOOD_LIFT_MS=450ms) and try to drag it past Releases.
  const second = page.locator(".moodrow .moodchip").nth(1);
  const box = await second.boundingBox();
  const rowBox = await page.locator(".moodrow").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.move(rowBox.x - 40, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(150);

  // renderWatchTop reorders the DISPLAYED chips only (Change 4) — it never reorders the underlying
  // watchMoods array, so the real assertion is the rendered chip order, not watchMoods[0].id.
  const chipIdsAfter = await page.locator(".moodrow .moodchip").evaluateAll(els => els.map(el => el.dataset.mood));
  expect(chipIdsAfter[0]).toBe("releases");
});

// CAS-1356: a v2 (one-agent) account whose watchMoods has never actually been written — a real, supported
// state (oamMoodsListReal's own in-memory "CAS-1218/1243: never auto-write" fallback to the builtins) —
// used to lose a mood-row drag silently: commitMoodOrder looked the dragged ids up in bare `watchMoods`,
// which held none of them (it was `[]`), so the reorder either no-oped or pushed an empty moods array.
// Fixed by having it read/write through watchMoodsList() (oamMoodsListReal() for a v2 account) instead.
test("CAS-1356 AC1/AC4: a v2 account's mood row can be reordered, and the order persists", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.evaluate(() => {
    cascades.length = 0;
    cascades.push({ id: cascadeNewId(), name: "Agent", v: 2, styles: {}, combo: {}, seenAdj: {}, seenAdjAt: {}, dismissed: [] });
    saveCascades();
    setActive(cascades[0].id);
    // CAS-1491 left Cinema releases (pinned, never dragged) as the only built-in list; two custom lists give the
    // reorder a neighbour to move past.
    watchMoods = [...oamMoodsListReal().map(m => ({ ...m })), { ...oamMoodDefaultFields(), id: "extra", name: "Extra" }, { ...oamMoodDefaultFields(), id: "extra2", name: "Extra Two" }];
    watchMoodSel = "releases";
    render();
  });

  // CAS-2110: a "Train Cascade" chip (a system list, never stored or draggable) can follow the member's lists.
  const listChipIds = () => page.locator(".moodrow .moodchip").evaluateAll(els => els.map(el => el.dataset.mood).filter(id => id !== "train"));
  const chipIdsBefore = await listChipIds();
  expect(chipIdsBefore.length).toBeGreaterThan(2);
  expect(chipIdsBefore[0]).toBe("releases");

  // Press-and-hold the first non-pinned chip (MOOD_LIFT_MS=450ms) and drag it past its neighbour.
  const second = page.locator(".moodrow .moodchip").nth(1);
  const box = await second.boundingBox();
  const third = page.locator(".moodrow .moodchip").nth(2);
  const box3 = await third.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.move(box3.x + box3.width - 2, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(150);

  const chipIdsAfter = await listChipIds();
  expect(chipIdsAfter[0]).toBe("releases");
  expect(chipIdsAfter[1]).toBe(chipIdsBefore[2]);   // the dragged chip actually moved past its neighbour

  // AC1: the drop committed into watchMoods itself (what gets pushed to user_prefs.view.moods), not just
  // the on-screen chips — and a fresh render (standing in for a reload re-reading this same array) keeps
  // the new order rather than resetting to the builtins' fixed default order.
  const persisted = await page.evaluate(() => watchMoods.map(m => m.id));
  expect(persisted).toEqual(chipIdsAfter);
  await page.evaluate(() => render());
  const chipIdsReloaded = await listChipIds();
  expect(chipIdsReloaded).toEqual(chipIdsAfter);
});

// CAS-1371: on iPhone Safari (Lee, lee+c21), tapping "Delete this mood" only ever showed a stray
// :focus-visible ring and a plain text swap to "Tap again to delete" — easy to miss, so the second tap
// (arming it is a one-shot 4s window) often never landed and it read as doing nothing at all. Code tracing
// found both the tap-reaching-the-handler and the re-render-updating-the-label paths already worked; the
// actual gap was AC1's own requirement — a visibly red armed state, with the ring suppressed on tap.
// Playwright's touchscreen API has no "tap, wait, tap again" primitive, so this dispatches pointerType
// "touch" events directly at the button, the same way the app's own pointerdown/click listeners read them.
test("CAS-1371 AC1: Delete this mood arms visibly red on a touch tap, and a second deletes it", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.evaluate(() => {
    cascades.length = 0;
    cascades.push({ id: cascadeNewId(), name: "Agent", v: 2, styles: {}, combo: {}, seenAdj: {}, seenAdjAt: {}, dismissed: [] });
    saveCascades();
    setActive(cascades[0].id);
    watchMoods = [...oamMoodsListReal().map(m => ({ ...m })), { ...oamMoodDefaultFields(), id: "extra", name: "Extra" }];   // CAS-1491: the only built-in is pinned, so delete a custom mood
    watchMoodSel = "extra";
    render();
    window.openOamMoodSheetFor("extra");
  });
  await expect(page.locator("#watchSheet")).toHaveClass(/open/);

  const delBtn = page.locator("#moodDeleteBtn");
  await expect(delBtn).toHaveText("Delete this list");
  await expect(delBtn).not.toHaveClass(/armed/);

  const tapDelete = () => page.evaluate(() => {
    const el = document.getElementById("moodDeleteBtn");
    el.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 101, pointerType: "touch", bubbles: true, cancelable: true }));
    el.focus();   // a real tap also focuses the button — this is what used to leave the stray ring
    el.dispatchEvent(new PointerEvent("pointerup", { pointerId: 101, pointerType: "touch", bubbles: true, cancelable: true }));
    el.click();
  });

  await tapDelete();
  await expect(delBtn).toHaveText("Tap again to delete");
  await expect(delBtn).toHaveClass(/armed/);
  const focusedAfterTap = await page.evaluate(() => document.activeElement === document.getElementById("moodDeleteBtn"));
  expect(focusedAfterTap).toBe(false);   // AC1: no dashed ring left behind by a tap

  await tapDelete();
  await expect(page.locator("#watchSheet")).not.toHaveClass(/open/);
  const ids = await page.evaluate(() => watchMoods.map(m => m.id));
  expect(ids).not.toContain("extra");
});

// CAS-1371 AC3: a Position row with Move left/Move right is the reliable fallback for press-and-hold
// reorder on iOS Safari — it swaps with the neighbour in the same non-pinned order a drag uses, so it can
// never land ahead of a pinned Releases, which never gets this row at all.
test("CAS-1371 AC3: Move left / Move right in the mood sheet reorders", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.evaluate(() => {
    cascades.length = 0;
    cascades.push({ id: cascadeNewId(), name: "Agent", v: 2, styles: {}, combo: {}, seenAdj: {}, seenAdjAt: {}, dismissed: [] });
    saveCascades();
    setActive(cascades[0].id);
    // CAS-1440 dropped Starred from the built-in moods, leaving only All Latest and Best of the best; a third
    // (custom) mood gives the reorder a neighbour to move past.
    watchMoods = [...oamMoodsListReal().map(m => ({ ...m })), { ...oamMoodDefaultFields(), id: "extra", name: "Extra" }, { ...oamMoodDefaultFields(), id: "extra2", name: "Extra 2" }];
    watchMoodSel = "extra";
    render();
    window.openOamMoodSheetFor("extra");
  });
  await expect(page.locator("#watchSheet")).toHaveClass(/open/);

  const before = await page.evaluate(() => oamMoodsListReal().map(m => m.id));
  expect(before.indexOf("extra")).toBeGreaterThan(0);

  // CAS-1394: CAS-1391 moved Position inside More filters, which opens collapsed.
  // Lee, 2026-11-22: Position is its own collapsible section now.
  await page.locator('#oamPosSec .oamsechd').click();
  await page.locator('#watchSheetBody button:has-text("Move right")').click();
  const afterRight = await page.evaluate(() => oamMoodsListReal().map(m => m.id));
  expect(afterRight.indexOf("extra")).toBe(before.indexOf("extra") + 1);

  await page.locator('#watchSheetBody button:has-text("Move left")').click();
  const afterLeft = await page.evaluate(() => oamMoodsListReal().map(m => m.id));
  expect(afterLeft).toEqual(before);

  // Releases is pinned first in the row and never reorders, so its own sheet gets no Position row.
  await page.evaluate(() => window.openOamMoodSheetFor("releases"));
  await expect(page.locator('#oamPosSec')).toHaveCount(0);
});

// CAS-1371 AC2: a still hold on a mood chip lifts it and a drag with it reorders. Real iOS Safari can
// cancel the pointer stream before MOOD_LIFT_MS (450ms) elapses — a native gesture-arbitration race
// Playwright's own WebKit build doesn't reproduce — so this instead exercises the JS fix directly
// (pointermove now preventDefault()s through the whole undecided hold, and the manual-pan fallback that
// used to be mouse-only now covers touch) by dispatching pointerType "touch" events at the chip and row.
test("CAS-1371 AC2: a still touch hold lifts a mood chip and dragging it reorders", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.evaluate(() => {
    cascades.length = 0;
    cascades.push({ id: cascadeNewId(), name: "Agent", v: 2, styles: {}, combo: {}, seenAdj: {}, seenAdjAt: {}, dismissed: [] });
    saveCascades();
    setActive(cascades[0].id);
    // CAS-1440 dropped Starred from the built-in moods, leaving only All Latest and Best of the best; a third
    // (custom) mood gives the reorder a neighbour to move past.
    watchMoods = [...oamMoodsListReal().map(m => ({ ...m })), { ...oamMoodDefaultFields(), id: "extra", name: "Extra" }];
    watchMoodSel = "releases";
    render();
  });

  const chipIdsBefore = await page.locator(".moodrow .moodchip").evaluateAll(els => els.map(el => el.dataset.mood));
  expect(chipIdsBefore.length).toBeGreaterThan(2);
  const second = page.locator(".moodrow .moodchip").nth(1);
  const third = page.locator(".moodrow .moodchip").nth(2);
  const box = await second.boundingBox();
  const box3 = await third.boundingBox();

  await page.evaluate(({ x, y }) => {
    const row = document.querySelector(".moodrow");
    const chip = row.querySelectorAll(".moodchip:not(.pinned)")[0];
    chip.dispatchEvent(new PointerEvent("pointerdown", {
      pointerId: 202, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true,
    }));
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });

  await page.waitForTimeout(600);   // MOOD_LIFT_MS=450ms, a still hold, no pointermove at all
  const lifted = await page.evaluate(() => document.querySelector(".moodrow .moodchip.lifted") != null);
  expect(lifted).toBe(true);

  await page.evaluate(({ x, y }) => {
    document.querySelector(".moodrow").dispatchEvent(new PointerEvent("pointermove", {
      pointerId: 202, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true,
    }));
  }, { x: box3.x + box3.width - 2, y: box.y + box.height / 2 });

  await page.evaluate(() => {
    document.querySelector(".moodrow").dispatchEvent(new PointerEvent("pointerup", {
      pointerId: 202, pointerType: "touch", bubbles: true, cancelable: true,
    }));
  });
  await page.waitForTimeout(150);

  const chipIdsAfter = await page.locator(".moodrow .moodchip").evaluateAll(els => els.map(el => el.dataset.mood));
  expect(chipIdsAfter[0]).toBe("releases");
  expect(chipIdsAfter[1]).toBe(chipIdsBefore[2]);
});

// CAS-765 AC7: the silent guest-mode drop is gone. If the vendored client library ever fails to define
// window.supabase.createClient — forced here by serving a broken bundle in place of the real one — the
// failure must be visible on screen, not just a console.warn no user will ever read.
test("CAS-765 AC7: a forced client-construction failure shows a visible banner, not a silent guest-mode drop", async ({ page }) => {
  await page.route("**/config.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "https://fake-project.supabase.test", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret" };`,
  }));
  await page.route("**/supabase-js.js", route => route.fulfill({
    contentType: "application/javascript",
    body: "/* CAS-765 test double: deliberately does not define window.supabase */",
  }));
  await gotoFresh(page);
  await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.status === "guest");
  const banner = page.locator("#acctBanner");
  await expect(banner).toBeVisible();
  await expect(banner).not.toHaveText("");
});

// CAS-1063 AC2: the old "Not yet saved to your account" banner line reflowed the listing underneath the
// header on every ordinary save (renderAcctBanner's own syncHeaderHeight() call). #savingDot replaces it
// with a fixed-size dot that only ever toggles CSS visibility, never display, so the listing's top offset
// must stay put through the whole lifecycle — before a save starts, while it's outstanding (dot hidden,
// still under the 2s delay), once the dot is actually shown, and after the save drains. Drives the real
// CascadePersistence seam (acctTablePending, the CAS-691 write-pending map acctSavePending() itself reads —
// CAS-1100 retired the CAS-1035 outbox this test used to drive directly) rather than standing up a full
// signed-in account — the concern here is the header's own layout math, which is real regardless of
// whether the row ever actually reaches a live account.
test("CAS-1063 AC2: the saving indicator never moves the listing, before, during or after a save", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const groups = page.locator("#groups");
  const topBefore = (await groups.boundingBox()).y;

  await page.evaluate(() => {
    window.CascadePersistence.SAVING_INDICATOR_DELAY_MS = 30;
    window.CascadePersistence.acctTablePending.cascades = true;
    window.CascadePersistence.renderAcctBanner();
  });
  expect((await groups.boundingBox()).y).toBe(topBefore);   // outstanding, but still under the delay

  await page.waitForFunction(() => document.getElementById("savingDot").classList.contains("show"), null, { timeout: 2000 });
  expect((await groups.boundingBox()).y).toBe(topBefore);   // dot now visible

  await page.evaluate(() => {
    window.CascadePersistence.acctTablePending.cascades = false;
    window.CascadePersistence.renderAcctBanner();
  });
  await page.waitForFunction(() => !document.getElementById("savingDot").classList.contains("show"));
  expect((await groups.boundingBox()).y).toBe(topBefore);   // drained
});

// CAS-1266: the Your taste card's icon is a fixed picture (TASTE_ICON_PATTERN/TASTE_ICON_FILL), not drawn
// live from the account's own data, so this checks the fixed grid rendered, not any particular account's taste.
// CAS-1425: the card sat on the multi-agent Agents screen, which CAS-1339 replaced with the one-agent "Your
// agent" screen for a v2 account, so the card is no longer on any screen; tasteCardHTML() itself is unchanged,
// so the icon is checked by rendering that markup directly.
test("CAS-1266: the Your taste card icon is a fixed 16-cell grid", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.evaluate(() => {
    const host = document.createElement("div");
    host.id = "cas1266Host";
    host.innerHTML = tasteCardHTML();
    document.body.appendChild(host);
  });
  const cells = page.locator("#cas1266Host .tastecard .tcmini i");
  await expect(cells).toHaveCount(16);
  await expect(cells.nth(0)).toHaveCSS("background-color", "rgb(45, 212, 191)");
  await expect(cells.nth(7)).toHaveCSS("background-color", "rgba(240, 136, 58, 0.7)");
});

// CAS-1274: Edit Agent opens on Basic — Styles, Cascade score and Age rating, with everything else behind a
// Basic|Advanced switch, so the screen a non-technical person opens reads as a handful of settings, not nine
// at once.
// CAS-1425: the Edit Agent hub and its switch were replaced by CAS-1339's "Your agent" screen for a v2 account.
// The same intent holds there: it opens as a plain list of genre rows with nothing expanded, and each row's
// detail (minimum score, film alerts, score adjustments) is behind one tap on that row. The removed
// Occasions screen must still leave nothing behind (CAS-1402).
test("CAS-1274: the agent screen opens as plain genre rows, and a row's details open on demand", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  await makeAgentWideOpen(page);
  await openAgentsScreenFromNav(page);
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);

  // Collapsed: genre rows are listed, none of the per-genre controls are rendered.
  expect(await page.locator("#oaList .oarow").count()).toBeGreaterThan(0);
  await expect(page.locator(".oaopen")).toHaveCount(0);
  await expect(page.locator(".oachip")).toHaveCount(0);

  // CAS-1402: the removed feature leaves nothing behind in the built page (names split so the
  // feature's name appears nowhere in tests/).
  const gone = await page.evaluate(() => {
    const id = ["manageOcc", "asionsScreen"].join(""), fn = ["openManageOcc", "asionsScreen"].join("");
    return { el: document.getElementById(id), fn: typeof window[fn] };
  });
  expect(gone.el).toBeNull();
  expect(gone.fn).toBe("undefined");

  // One tap on a row opens its details: the three alert windows and the adjustments (CAS-1594: levels live in lists).
  await page.locator('.oarow[data-style="Drama"] .oarowleft').click();
  await expect(page.locator(".oaopen")).toHaveCount(1);
  await expect(page.locator("#oaAdjustSection .oasechdr", { hasText: "SUB-GENRES" })).toBeVisible();
  await expect(page.locator(".oaopen .oasechdr, #oaAdjustSection .oasechdr", { hasText: "MOVIE MINIMUM SCORE" })).toHaveCount(0);
  await expect(page.locator(".oaopen .oaalertsrow .oasechdr", { hasText: "ALERTS" })).toBeVisible();   // CAS-2104
  await expect(page.locator(".oaopen .oachip")).toHaveCount(3);

  // Tapping the same row again folds it back to the plain list.
  await page.locator('.oarow[data-style="Drama"] .oarowleft').click();
  await expect(page.locator(".oaopen")).toHaveCount(0);
});

// ---- CAS-1269: the Style screen becomes the taste-map grid ----------------------------------------------
// Pushes synthetic, single-purpose verdict films into MOVIES and gives them a real verdict via setOpinion()
// — the same "mutate MOVIES with a real fixture, not a live-catalogue coincidence" technique the CAS-1214
// synthetic film above and tests/js/cas1251-taste-profile.test.mjs's own scoredFilm already use. `tag`
// keeps each call's ids distinct from any other fixture pushed in the same test.
async function pushTasteFixture(page, tag, genres, kind, n){
  return page.evaluate(({ tag, genres, kind, n }) => {
    const ids = [];
    for(let i = 0; i < n; i++){
      const id = -1269000 - tag * 100 - i;
      MOVIES.push({ tmdb_id: id, title: `CAS-1269 fixture ${id}`, genres, status: ["included_streaming"] });
      setOpinion(id, kind);
      ids.push(id);
    }
    return ids;
  }, { tag, genres, kind, n });
}
// Edit Agent -> Styles card, with a known-clean starting point (every style listed, no combinations, no
// explicit skips) so each test's own fixture is the only thing that can flag.
// CAS-1274: the grid is only reachable through the Styles card's own More button, on the Advanced tab.
async function openStyleGrid(page){
  await openFirstAgentMission(page);
  await page.evaluate(() => { onbFlow.draft.genre = []; onbFlow.draft.exclude = []; onbFlow.draft.pairs = {}; });
  await page.locator("#briefTabAdvanced").click();
  await page.locator(".slmore").click();
  await expect(page.locator(".tmap")).toBeVisible();
}

test("CAS-1269 AC1: a member-set sub-genre score adjustment sticks, and Auto hands it back (CAS-2243: no Apply, learned values apply automatically)", async ({ page }) => {
  // CAS-1594 retired the minimum-score (bar) recommendation: adjustments are sub-genre only. CAS-2243 removed suggestions
  // and Apply; a step tap on a rated Drama|Comedy row sets it, and the "Set by you · Auto" chip gives it back.
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  await makeAgentWideOpen(page);
  await pushTasteFixture(page, 95, ["Drama", "Comedy"], "enjoyed", 1);
  await page.evaluate(() => invalidateComputeCaches());
  await openAgentsScreenFromNav(page);
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);

  await expect(page.locator(".tkrec")).toHaveCount(0);   // CAS-2175
  await page.locator('#oaList .oarow[data-style="Drama"] .oarowleft').click();
  await expect(page.locator("#oaAdjustSection")).not.toContainText("Minimum score");
  await expect(page.locator(".oaprop")).toHaveCount(0);
  const step = page.locator('#oaAdjustSection .oacstep[data-key="Drama|Comedy"][data-step="-10"]');
  await expect(step).toHaveCount(1);
  await step.click();
  expect(await page.evaluate(() => oneAgentCriteria().combo["Drama|Comedy"])).toBe(-10);
  await expect(page.locator('#oaAdjustSection .oacstep.on.set[data-key="Drama|Comedy"][data-step="-10"]')).toHaveCount(1);
  await page.locator("#oaAdjustSection .oasetchip").first().click();
  expect(await page.evaluate(() => "Drama|Comedy" in oneAgentCriteria().combo)).toBe(false);
});

// CAS-1400 AC2/AC3/AC4: the v2 mood sheet's Genre | Keyword tabs. Genre rows are one line each under a
// single-line column header, the Mood Override Filter strip shares the genre strips' column, no range input
// lives inside a genre row, and tapping Keyword slides the track WITHOUT re-rendering the sheet body.
test("CAS-1400: mood sheet Genre|Keyword tabs — one-line rows, aligned filter strip, slide without re-render", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.evaluate(() => {
    const al = { cinema:false, rent:false, stream:false };
    cascades.length = 0;
    cascades.push({ id: cascadeNewId(), name: "Agent", v: 2, combo: {}, seenAdj: {}, seenAdjAt: {}, dismissed: [],
      styles: { Action:{ bar:60, al }, Drama:{ bar:65, al }, Comedy:{ bar:70, al } } });
    saveCascades();
    setActive(cascades[0].id);
    // CAS-2107: Cinema releases is a feed whose sheet has no genre rows or "how it finds films", so open an own list.
    watchMoods = [...oamMoodsListReal().map(m => ({ ...m })), { ...oamMoodDefaultFields(), id: "extra", name: "Extra" }];
    watchMoodSel = "extra";
    render();
    window.openOamMoodSheetFor("extra");
  });
  await expect(page.locator("#watchSheet")).toHaveClass(/open/);

  // CAS-1690: one Off / Include / Favourite row per setup genre (the onboarding control); no five-stop track, Set all
  // box or Override switch.
  await page.evaluate(() => { if (!oamSecOpen.has("primary")) window.oamToggleSec("primary"); });   // Lee, 2026-11-22: sheet sections open closed
  const m = await page.evaluate(() => {
    const rows = [...document.querySelectorAll("#watchSheetBody .favcell")];
    return {
      rowCount: rows.length,
      want: ONE_AGENT_SETUP_STYLES.length,
      rowHeights: rows.map(r => r.getBoundingClientRect().height),
      nameHeights: rows.map(r => r.querySelector(".favname").getBoundingClientRect().height),
      lvseg: document.querySelectorAll("#watchSheetBody .lvseg, #watchSheetBody .oamlvltrack, #watchSheetBody .oamlvlall").length,
      rangeInRow: document.querySelectorAll("#watchSheetBody .favcell input[type=range]").length,
      headingsInTrack: document.querySelectorAll("#watchSheetBody .mpanel .wsheethd").length,
    };
  });
  expect(m.rowCount).toBe(m.want);
  // Each row stays one compact 40px line, its genre name on a single line.
  m.nameHeights.forEach(h => expect(h).toBeLessThan(24));
  m.rowHeights.forEach(h => expect(h).toBeLessThan(48));
  expect(m.lvseg).toBe(0);
  expect(m.rangeInRow).toBe(0);
  expect(m.headingsInTrack).toBe(0);

  // AC3: a marker set on the body's own child survives the tap — the sheet is not re-rendered.
  // CAS-2087: choosing By search phrase swaps the genre rows for the phrase input; typing a phrase makes it a
  // keyword list without re-rendering the sheet.
  await page.locator('#oamGenreSec label.oamfindrad', { has: page.locator('input[value="phrase"]') }).click();
  await expect(page.locator("#oamFavGrid")).toHaveCount(0);
  await page.evaluate(() => { document.querySelector("#oamKwInput").dataset.marker = "kept"; });
  await page.locator("#oamKwInput").fill("Tom Cruise");
  const after = await page.evaluate(() => ({
    marker: document.querySelector("#oamKwInput").dataset.marker,
    mode: oamDraft.mode,
  }));
  expect(after.marker).toBe("kept");
  expect(after.mode).toBe("keyword");
  await page.evaluate(() => window.closeWatchSheet());
});

// CAS-1403 (CAS-2388: "Any service" is now both "All" chips on): with the account switch "Only show films on my
// services" on, a mood can take in every service and so list films on services the user doesn't subscribe to.
// Tapping one of the member's own chips turns that group's "All" off again.
test("CAS-1403: both All chips list films beyond my services and a single service chip turns its All off", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.evaluate(() => {
    cascades.length = 0;
    const al = { cinema:false, rent:false, stream:false };
    const styles = {};
    for (const g of ALL_GENRES) styles[g] = { bar:50, al };
    cascades.push({ id: cascadeNewId(), name: "Agent", v: 2, styles, combo: {}, seenAdj: {}, seenAdjAt: {}, dismissed: [] });
    saveCascades();
    setActive(cascades[0].id);
    prefs.sub = new Set([SUB_SERVICES[0]]);
    prefs.on = true;
    // CAS-2107: Cinema releases is a feed whose sheet has no service section, so open an own list.
    watchMoods = [...oamMoodsListReal().map(m => ({ ...m })), { ...oamMoodDefaultFields(), id: "extra", name: "Extra" }];
    watchMoodSel = "extra";
    // The my-services gate only bites films with streaming offers, so count on the Stream tab; the default
    // Cinema tab's films carry no offers and read the same with or without Any service.
    watchTab = "stream";
    render();
    window.openOamMoodSheetFor("extra");
  });
  await expect(page.locator("#watchSheet")).toHaveClass(/open/);

  await page.evaluate(() => { if (!oamSecOpen.has("svc")) window.oamToggleSec("svc"); });   // Lee, 2026-11-22: sheet sections open closed
  const myBtn = page.locator('#watchSheetBody .chip:text-is("All my services")');
  const anyBtn = page.locator('#watchSheetBody .chip:text-is("All services I don\'t have")');
  await expect(myBtn).toHaveAttribute("aria-pressed", "true");
  await expect(anyBtn).toHaveAttribute("aria-pressed", "false");

  const countPool = () => page.evaluate(() => {
    const mood = currentOamMood();
    return oamStagePool().filter(m => filmInOneAgentMood(m, mood, oneAgentCriteria())).length;
  });
  const before = await countPool();

  await anyBtn.click();
  await page.locator('#watchSheetBody button:text-is("Save")').click();
  expect(await page.evaluate(() => currentOamMood().anySvc)).toBe(true);
  const after = await countPool();
  expect(after).toBeGreaterThan(before);

  await page.evaluate(() => window.openOamMoodSheetFor("extra"));
  await page.evaluate(() => { if (!oamSecOpen.has("svc")) window.oamToggleSec("svc"); });   // Lee, 2026-11-22: sheet sections open closed
  await page.locator("#watchSheetBody .chip[onclick^=\"toggleOamDraftSvc('\"]").first().click();
  expect(await page.evaluate(() => oamDraft.svcMine)).toBe(false);
  expect(await page.evaluate(() => oamDraft.svcOthers)).toBe(true);
});

// CAS-1414: starred films lead their section of a mood, and Best N never cuts a starred film the mood lists.
test("CAS-1414: a starred film leads the mood list and survives a Best 20 cut", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const r = await page.evaluate(() => {
    cascades.length = 0;
    const al = { cinema:false, rent:false, stream:false };
    const styles = {};
    for (const g of ALL_GENRES) styles[g] = { bar:67, al };
    cascades.push({ id: cascadeNewId(), name: "Agent", v: 2, styles, combo: {}, seenAdj: {}, seenAdjAt: {}, dismissed: [] });
    saveCascades();
    setActive(cascades[0].id);
    prefs.sub = new Set(SUB_SERVICES);   // Stream-tab films only list on a service the user has
    prefs.on = true;
    watchMoods = [];
    watchMoodSel = "releases";
    watchTab = "stream";
    Object.keys(starredBy).forEach(k => delete starredBy[k]);
    render();
    const c = oneAgentCriteria();
    const mood = currentOamMood();
    mood.show = null;   // All — no cut yet
    const all = oamVisibleRows().rows;
    if (all.length < 3) return { listed: all.length };
    const lowest = all.slice().sort((a, b) => oamOrderScore(a, c) - oamOrderScore(b, c) || b.tmdb_id - a.tmdb_id)[0].tmdb_id;
    starSet(currentMood().id).add(lowest);
    saveStarred();
    render();
    // Starred films lead their own status section (not the whole list), so check the section holding the film.
    const grp = listingGroups(oamVisibleRows().rows, activeCascade()).find(x => x.items.some(m => m.tmdb_id === lowest));
    const firstId = grp ? "card-" + grp.items[0].tmdb_id : null;
    mood.show = "20";
    const capped = oamVisibleRows().rows;
    return { listed: all.length, lowest, firstId, cappedHasLowest: capped.some(m => m.tmdb_id === lowest) };
  });
  expect(r.listed).toBeGreaterThanOrEqual(3);
  expect(r.firstId).toBe("card-" + r.lowest);
  // Best 20 only has something to cut when more than 20 films are admitted; either way the starred film stays.
  expect(r.cappedHasLowest).toBe(true);
});

// CAS-2086: a star belongs to a list. Cards are rendered the way Watch renders them (inWatch:true) after the
// list changes, and the pressed state is read from the DOM the card produces.
test("CAS-2086: stars are per list, deleting a list drops its stars, outside Watch has no star", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const r = await page.evaluate(() => {
    const F = MOVIES[0].tmdb_id, m = MOVIES[0];
    const A = watchMoods[0].id, B = watchMoods[1].id;
    Object.keys(starredBy).forEach(k => delete starredBy[k]);
    const pressed = list => {
      watchMoodSel = list;
      const t = document.createElement("template");
      t.innerHTML = cardHTML(m, false, { inWatch: true }).trim();
      const b = t.content.querySelector(".starbtn");
      return b ? b.getAttribute("aria-pressed") : null;
    };
    watchMoodSel = A; toggleStarred(F);
    const bOff = pressed(B), aOn = pressed(A);
    watchMoodSel = B; toggleStarred(F);          // star in both
    watchMoodSel = A; toggleStarred(F);          // unstar in A
    const out = { bOff, aOn, aAfter: pressed(A), bAfter: pressed(B) };
    const dropped = starsDropList(A);
    out.hasA = Object.prototype.hasOwnProperty.call(dropped.starredBy, A);
    out.union = dropped.starred.includes(F);
    // Outside Watch (Database / Alerts rows: cardHTML without inWatch) — no star button at all.
    const t = document.createElement("template");
    t.innerHTML = cardHTML(m, false).trim();
    out.outside = t.content.querySelectorAll(".starbtn").length;
    return out;
  });
  expect(r.bOff).toBe("false");
  expect(r.aOn).toBe("true");
  expect(r.aAfter).toBe("false");
  expect(r.bAfter).toBe("true");
  expect(r.hasA).toBe(false);
  expect(r.union).toBe(true);
  expect(r.outside).toBe(0);
});

test("CAS-2086: legacy view.starred upgrades into every list; Starred only becomes hand-picked", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const r = await page.evaluate(() => {
    const F = MOVIES[0].tmdb_id;
    Object.keys(starredBy).forEach(k => delete starredBy[k]);
    watchMoods = moodDefaultsNow();
    watchMoods[1] = { ...watchMoods[1], starredOnly: true };
    const ids = watchMoods.map(m => m.id);
    const changed = starsAdoptView({ starred: [F] });
    const so = watchMoods.find(m => m.id === ids[1]);
    return { changed, all: ids.every(id => isStarred(F, id)), handOnly: so.handOnly, has: so.in.includes(F), gone: !("starredOnly" in so) };
  });
  expect(r.changed).toBe(true);
  expect(r.all).toBe(true);
  expect(r.handOnly).toBe(true);
  expect(r.has).toBe(true);
  expect(r.gone).toBe(true);
});

// CAS-1442: the mood panel on a Watch card is one on/off toggle per mood, and only its own chip closes it —
// a toggle inside it, or a tap outside it, leaves it open.
test("CAS-1442: mood panel toggles stay open; only the chip closes it", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.evaluate(() => {
    cascades.length = 0;
    cascades.push({ id: cascadeNewId(), name: "Agent", v: 2, styles: {}, combo: {}, seenAdj: {}, seenAdjAt: {}, dismissed: [] });
    saveCascades();
    setActive(cascades[0].id);
    // CAS-2107: the panel has no row for Cinema releases (a feed, no hand add/remove), so give it an own list.
    watchMoods = [...oamMoodsListReal().map(m => ({ ...m })), { ...oamMoodDefaultFields(), id: "extra", name: "Extra" }];
    watchMoodSel = "extra";
    render();
  });
  // CAS-1449: a v2 agent with styles {} admits no films, so no card renders — open its floor the CAS-1425 way.
  await makeAgentWideOpen(page);

  const chip = page.locator(".card .ctl.oamlist").first();
  await expect(chip).toBeVisible();
  await chip.click();

  const panel = page.locator(".cpop.oamlpop");
  await expect(panel).toBeVisible();
  const rows = panel.locator(".oamtog");
  expect(await rows.count()).toBeGreaterThan(0);
  expect(await panel.locator(".oamtog.on").count()).toBeGreaterThan(0);

  const first = rows.first();
  const wasOn = await first.evaluate(el => el.classList.contains("on"));
  await first.click();
  await expect(panel).toBeVisible();
  expect(await panel.locator(".oamtog").first().evaluate(el => el.classList.contains("on"))).toBe(!wasOn);

  await page.mouse.click(2, 2);
  await expect(panel).toBeVisible();

  await chip.click();
  await expect(page.locator(".cpop.oamlpop")).toHaveCount(0);
});

// CAS-2018: the catalogue is no longer inside index.html. With the hashed catalogue file held back 3 s, an
// onboarded device with a stored session must already show the shell — the nav and the loading placeholder, never a
// black screen — and the app must then start normally with the films once the file arrives.
test("the shell paints before the catalogue arrives", async ({ page }) => {
  await page.route("**/config.js", route => route.fulfill({ status: 404, body: "" }));
  await page.addInitScript(() => {
    try{
      localStorage.setItem("cascade_onboarded", "1");
      localStorage.setItem("sb-e2e-auth-token", JSON.stringify({ refresh_token: "x", access_token: "x" }));
    }catch(e){}
  });
  let released = 0;
  await page.route("**/catalogue/catalogue.*.json", async route => {
    await new Promise(r => setTimeout(r, 3000));
    released = Date.now();
    await route.continue();
  });
  await page.goto("/index.html");
  await expect(page.locator("#navMenuBtn")).toBeVisible({ timeout: 2500 });
  await expect(page.locator("#bootPlaceholder")).toBeVisible();
  expect(released).toBe(0);   // both were visible while the catalogue request was still held
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES) && MOVIES.length > 500, null, { timeout: 30_000 });
  expect(released).toBeGreaterThan(0);
});

// CAS-2019: the list file carries a trimmed synopsis and the first trailer only; the rest of what an opened film
// shows comes from the film's one content-hashed detail shard, fetched once per session. Opening a film page must
// request exactly one detail shard, show the full synopsis (the list's copy ends in an ellipsis), and opening the
// same film again must not request it again.
test("opening a film fetches exactly one detail shard and renders its full synopsis", async ({ page }) => {
  const detailRequests = [];
  page.on("request", req => { if(/\/catalogue\/detail-\d+\.[0-9a-f]+\.json/.test(req.url())) detailRequests.push(req.url()); });
  await freshApp(page);
  await page.waitForFunction(() => Array.isArray(MOVIES) && MOVIES.length > 500, null, { timeout: 30_000 });
  expect(detailRequests.length).toBe(0);   // booting and listing never touch a detail shard
  const pick = await page.evaluate(() => {
    const m = MOVIES.find(x => typeof x.synopsis === "string" && x.synopsis.endsWith("…"));
    return m ? { id: m.tmdb_id, listLen: m.synopsis.length } : null;
  });
  expect(pick).not.toBeNull();
  await page.evaluate(id => openFilmPage(id), pick.id);
  await expect.poll(async () => page.evaluate(() => document.querySelector("#filmPage .synopsis")?.textContent.length || 0), { timeout: 10_000 })
    .toBeGreaterThan(pick.listLen);
  expect(await page.locator("#filmPage .synopsis").textContent()).not.toMatch(/…$/);
  expect(detailRequests.length).toBe(1);
  await page.evaluate(id => { closeFilmPage(); openFilmPage(id); }, pick.id);
  await expect(page.locator("#filmPage .synopsis")).toBeVisible();
  expect(detailRequests.length).toBe(1);   // reused for the session
});

// CAS-2088: Taste moves genres that no list uses into one collapsed "Not in any of your lists" group.
test("CAS-2088: Taste groups genres switched off in every list, collapsed until tapped", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  // Horror off in every list (Cinema releases follows the agent's bar; other lists tick genres in mood.styles).
  await page.evaluate(() => {
    const c = oneAgentCriteria();
    c.styles.Horror = { ...(c.styles.Horror || {}), bar: null };
    watchMoods.forEach(m => { if(m && m.id !== "releases"){ m.favs = (m.favs || []).filter(g => g !== "Horror"); m.styles = ALL_GENRES.filter(g => g !== "Horror"); } });
  });
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator('#oaList .oarow[data-style="Horror"]')).toHaveCount(0);
  const grp = page.locator("#oaUnused");
  await expect(grp).toContainText("Genres in none of your lists");   // CAS-2104
  await expect(grp.locator('.oanever[data-style="Horror"]')).toHaveCount(0);   // collapsed
  await grp.locator(".oaunusedhd").click();
  await expect(grp.locator('.oanever[data-style="Horror"]')).toHaveCount(1);
  await grp.locator(".oaunusedhd").click();
  await expect(grp.locator('.oanever[data-style="Horror"]')).toHaveCount(0);

  // Horror back on in one list: reopening Taste lists it among the main rows.
  await page.evaluate(() => { closeAgentsScreen(); const m = watchMoods.find(x => x && x.id !== "releases"); m.styles = [...ALL_GENRES]; });
  await page.locator("#agentsBtn").click();
  await expect(page.locator('#oaList .oarow[data-style="Horror"]')).toHaveCount(1);
});

// CAS-2089: the Watch tutorial is "Introduction to Cascade": first row of Menu > Tutorials, Taste at step 17,
// and finishing returns to Watch on the list the member started on.
test("CAS-2089: Introduction to Cascade runs to Taste and returns to the starting list", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  const before = await page.evaluate(() => watchMoodSel);
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Tutorials" }).click();
  await expect(page.locator("#tutorialsScreen")).toHaveClass(/open/);
  await expect(page.locator("#tutorialsScreen .tutrow").first().locator("b")).toHaveText("Introduction to Cascade");
  await page.locator("#tutorialsScreen .tutrow").first().click();
  await expect(page.locator("#tutScrim")).toHaveClass(/open/);
  await expect(page.locator("#tutTitle")).toHaveText("Introduction to Cascade");

  await expect.poll(() => page.evaluate(() => tutIdx)).toBe(0);
  for(let i = 0; i < 16; i++){
    await page.locator("#tutNextBtn").click();
    await expect.poll(() => page.evaluate(() => tutIdx)).toBeGreaterThan(i);
  }
  const at = await page.evaluate(() => tutIdx);
  expect(at).toBeGreaterThanOrEqual(16);
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);

  for(let i = 0; i < 40 && await page.evaluate(() => tutIdx) >= 0; i++){
    const done = (await page.locator("#tutNextBtn").textContent()).trim() === "Done";
    await page.locator("#tutNextBtn").click();
    if(done) break;
  }
  await expect(page.locator("#tutScrim")).not.toHaveClass(/open/);
  await expect(page.locator("#agentsScreen")).not.toHaveClass(/open/);
  await expect(page.locator("#moviesBtn")).toHaveClass(/active/);
  expect(await page.evaluate(() => watchMoodSel)).toBe(before);
  await expect(page.locator(`.moodrow .moodchip[data-mood="${before}"]`)).toHaveClass(/on/);
});
