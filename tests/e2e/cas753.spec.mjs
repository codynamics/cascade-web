// CAS-753: Watch list gets a "Show only available on my services" filter, default ON — the Streaming
// section stops listing films only available on a service the viewer hasn't picked.
//
// The real catalogue carries no title with a guaranteed-known, guaranteed-picked-or-not service on it at
// test-authoring time (see tests/js/data-integrity.test.mjs), so this seeds synthetic films straight past
// deriveStatus, same technique cas342.spec.mjs used for the same reason — passes()/primaryStatus()/
// matchesServices() only ever read status/offers off whatever they're given. Each film is PINNED to a real
// onboarded agent (CAS-709's pinnedTo) so listedBy() admits it without depending on catalogue-derived taste
// matching, and its Watch On level is armed by hand with winsSource "manual" (the same technique
// cas751.spec.mjs uses) so recomputeFound() never re-derives it out from under the test.
import { test, expect } from "@playwright/test";
import { toShortlist, finishFlow, toListing, settleListing } from "./helpers.mjs";

const FILM_ON = 900753001;       // offer on a service the viewer picks
const FILM_OFF = 900753002;      // offer on a service the viewer does NOT pick
const FILM_UPCOMING = 900753003; // no offers at all — cinema/upcoming, untouched by this filter

async function toWatchScreen(page, kind){
  await toShortlist(page, kind);
  await finishFlow(page);
  await toListing(page);
  return page.evaluate(() => cascades[0].id);
}

async function seedStreamFilms(page, cascadeId){
  await page.evaluate(({ cascadeId, onId, offId }) => {
    // CAS-1729: clear the account-wide gates (language "xx" -> passesTasteBase, confirmed offer -> showable(),
    // _fixture -> no status rederive), as tests/js/invariants.test.mjs's fixtureFilm does.
    // CAS-1765: NOT _fixture — matchesServices() returns true for a fixture film (CAS-491), so the service gate
    // under test never ran and the not-my-service film always listed. claimedStatus stands in for the pipeline's
    // claim, which deriveStatus() reads (captureClaimedStatus only runs at load).
    const FIX = { language: "xx", availability_confidence: "confirmed", genres: [], age_rating: null,
      claimedStatus: ["included_streaming"] };
    MOVIES.push({ tmdb_id: onId, title: "CAS-753 — On My Service", status: ["included_streaming"],
      offers: [{ type: "sub", service: "Stan", price: null }], ...FIX });
    MOVIES.push({ tmdb_id: offId, title: "CAS-753 — Not My Service", status: ["included_streaming"],
      offers: [{ type: "sub", service: "Mubi", price: null }], ...FIX });
    [onId, offId].forEach(id => {
      const e = entryFor(id);
      e.pinnedTo = [cascadeId];
      e.wins = { stream: true };
      e.winsSource = { stream: "manual" };
    });
    // CAS-1676: the one-agent Watch listing (CAS-1341) is the selected list's own pool, not "every film an agent
    // lists" — pinnedTo/wins above no longer get a synthetic film onto the screen, so the AC4 dead end never
    // rendered. Add both films to the selected list by hand (mood.in is always admitted), as CAS-1667/CAS-1669.
    if(!watchMoods.some(m => m && m.v2)) watchMoods = oamMoodDefaultsNow();
    const mood = watchMoods.find(m => m && m.v2 && m.id === watchMoodSel) || watchMoods.find(m => m && m.v2);
    if(mood) mood.in = [...(mood.in || []), onId, offId];
  }, { cascadeId, onId: FILM_ON, offId: FILM_OFF });
}

async function setMyServices(page, subs){
  await page.evaluate(subs => {
    prefs.sub.clear(); subs.forEach(s => prefs.sub.add(s));
    prefs.store.clear();
    prefs.on = true; savePrefs();
  }, subs);
}

async function toStreamTab(page){
  await page.evaluate(() => setWatchTab("stream"));
  await settleListing(page);
}

test.afterEach(async ({ page }) => {
  await page.evaluate(ids => {
    ids.forEach(id => {
      const i = MOVIES.findIndex(m => m.tmdb_id === id);
      if(i >= 0) MOVIES.splice(i, 1);
      delete notify[id];
    });
  }, [FILM_ON, FILM_OFF, FILM_UPCOMING]);
});

test("CAS-753 AC1/AC2: default on hides a film only on an unpicked service; the Filters toggle restores it", async ({ page }) => {
  // CAS-1674 (Decision 30 Nov, option a): the account-wide "only my services" toggle is superseded by the
  // per-list service scope — a list on "My services" (the default) hides a film only on a service you haven't
  // picked; a list set to "Any service" (Lee, 9 Nov) or to one service is not limited to your services. The
  // films must meet the list's own rules (a hand-added mood.in film bypasses every gate, services included),
  // so this uses a Drama-favourite list over rule-passing fixtures instead of seedStreamFilms.
  await toWatchScreen(page, "stream");
  await page.evaluate(({ onId, offId }) => {
    // CAS-1765: NOT _fixture (matchesServices() lets every fixture film through, CAS-491); claimedStatus is what
    // deriveStatus() reads for a film pushed after load.
    const FIX = { language: "xx", availability_confidence: "confirmed", genres: ["Drama"],
      age_rating: null, wm_user_rating: 90, wm_critic_score: 90, claimedStatus: ["included_streaming"] };
    MOVIES.push({ tmdb_id: onId, title: "CAS-753 — On My Service", status: ["included_streaming"],
      offers: [{ type: "sub", service: "Stan", price: null }], ...FIX });
    MOVIES.push({ tmdb_id: offId, title: "CAS-753 — Not My Service", status: ["included_streaming"],
      offers: [{ type: "sub", service: "Mubi", price: null }], ...FIX });
    const styles = {};
    Object.keys(TASTE_SHORT).forEach(g => { styles[g] = { bar: 0, al: { cinema: true, rent: true, stream: true } }; });
    cascades[0].styles = styles;
    saveCascades();
    watchMoods = [{ ...oamMoodDefaultFields(), id: "cas753", v2: true, name: "CAS-753", styles: ["Drama"], favs: ["Drama"] }];
    watchMoodSel = "cas753";
    invalidateComputeCaches();
  }, { onId: FILM_ON, offId: FILM_OFF });
  await setMyServices(page, ["Stan"]);
  await page.evaluate(() => render());
  await toStreamTab(page);

  await expect(page.locator(`#card-${FILM_ON}`)).toBeVisible();
  await expect(page.locator(`#card-${FILM_OFF}`)).toHaveCount(0);
  const before = Number(await page.locator('#groups .group[data-g="included_streaming"] .gcount').textContent());

  // AC2: the list sheet's "Any service" chip restores the hidden film (draft — it takes a Save to apply), and
  // the section count moves to match.
  await page.evaluate(() => {
    window.openOamMoodSheetFor("cas753");
    if (!oamSecOpen.has("svc")) window.oamToggleSec("svc");
  });
  const anyBtn = page.locator('#watchSheetBody .chip:text-is("All services I don\'t have")');   // CAS-2388: with All my services on, both All chips = every service
  await expect(page.locator('#watchSheetBody .chip:text-is("All my services")')).toHaveAttribute("aria-pressed", "true");
  await anyBtn.click();
  await page.locator('#watchSheetBody button:text-is("Save")').click();

  await expect(page.locator(`#card-${FILM_OFF}`)).toBeVisible();
  const after = Number(await page.locator('#groups .group[data-g="included_streaming"] .gcount').textContent());
  expect(after).toBeGreaterThan(before);
});

// CAS-1675: CAS-1247 (C4) retired the toggle's own persistence — mineOnly now rides inside whichever mood is
// applied/saved (app_template.html ~11741), so a bare setWatchMineOnly(false) is session-only and a reload
// lands back on the default, on. The app is right; this asserts that, not the retired persistence.
test("CAS-753 AC3: the toggle no longer persists on its own across a reload; a brand new list still starts on", async ({ page }) => {
  await toWatchScreen(page, "stream");
  // CAS-1150 requeue: pin to "stream" explicitly rather than reading watchMineOnly[watchTab] — watchTab
  // itself is never persisted (pickLandingWatchTab re-derives it from the catalogue on every boot,
  // app_template.html ~18271/19300), so a reload can land on a different tab than whichever one was active
  // when the toggle was set, and this test isn't about which tab happens to land, only whether the toggle
  // itself survives a reload.
  await page.evaluate(() => { setWatchTab("stream"); setWatchMineOnly(false); });
  await expect.poll(() => page.evaluate(() => watchMineOnly.stream)).toBe(false);

  await page.reload();
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  expect(await page.evaluate(() => watchMineOnly.stream)).toBe(true);

  // A record this device has never seen before (nothing stored yet) takes the default — on.
  await page.evaluate(() => localStorage.removeItem("cascade_watch_mineonly"));
  await page.reload();
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  expect(await page.evaluate(() => watchMineOnly.stream)).toBe(true);
});

test("CAS-753 AC4: on with no services picked shows the honest dead end, not a silent empty list", async ({ page }) => {
  await toWatchScreen(page, "stream");
  // CAS-1796: the dead end belongs to a list limited to My services with none picked, so seed rule-passing Drama films
  // in a Drama-favourite list (as AC1/AC2) — NOT hand-added mood.in films, which bypass the services gate — and keep
  // the account's services switch on with nothing picked.
  await page.evaluate(({ onId, offId }) => {
    const FIX = { language: "xx", availability_confidence: "confirmed", genres: ["Drama"],
      age_rating: null, wm_user_rating: 90, wm_critic_score: 90, claimedStatus: ["included_streaming"] };
    MOVIES.push({ tmdb_id: onId, title: "CAS-753 — On My Service", status: ["included_streaming"],
      offers: [{ type: "sub", service: "Stan", price: null }], ...FIX });
    MOVIES.push({ tmdb_id: offId, title: "CAS-753 — Not My Service", status: ["included_streaming"],
      offers: [{ type: "sub", service: "Mubi", price: null }], ...FIX });
    const styles = {};
    Object.keys(TASTE_SHORT).forEach(g => { styles[g] = { bar: 0, al: { cinema: true, rent: true, stream: true } }; });
    cascades[0].styles = styles;
    saveCascades();
    watchMoods = [{ ...oamMoodDefaultFields(), id: "cas753", v2: true, name: "CAS-753", styles: ["Drama"], favs: ["Drama"] }];
    watchMoodSel = "cas753";
    invalidateComputeCaches();
    prefs.sub.clear(); prefs.store.clear(); prefs.on = true; savePrefs();
    render();
  }, { onId: FILM_ON, offId: FILM_OFF });
  await toStreamTab(page);

  const empty = page.locator("#groups .empty");
  await expect(empty).toBeVisible();
  await expect(empty).toContainText(/services/i);
  await expect(empty.locator(".ctabtn")).toBeVisible();
  // CAS-1901: the message and its button appear once on Watch, and the toggle is named by its real label.
  await expect(page.locator("#groups .ctabtn, #cascDetail .ctabtn")).toHaveCount(1);
  await expect(page.locator("#cascDetail .warnnote")).toHaveCount(0);
  await expect(empty).toContainText('"Only show movies on my services"');
  await expect(empty).not.toContainText("Show only available on my services");
  // CAS-1908: the headline names the toggle by its exact label and uses no internal "scope" jargon.
  await expect(empty.locator(".eh")).toContainText("Only show movies on my services");
  await expect(empty.locator(".eh")).not.toContainText(/scope/i);

  // CAS-1900: the button opens the Menu's My Streaming Services screen, with no "My Cascade" text.
  await empty.locator(".ctabtn").first().click();
  await expect(page.locator("#onbStep.open")).toBeVisible();
  await expect(page.locator("#onbStep")).toContainText("My Streaming Services");
  await expect(page.locator("#onbStep")).not.toContainText(/already 4 of 5|My Cascade/i);
  expect(await page.evaluate(() => menuStepOn)).toBe(true);
});

test("CAS-753 AC5: a cinema/upcoming movie (no offers) is unaffected by the toggle either way", async ({ page }) => {
  const cascadeId = await toWatchScreen(page, "cinema");
  await page.evaluate(({ cascadeId, id }) => {
    MOVIES.push({ tmdb_id: id, title: "CAS-753 — Upcoming Untouched", status: ["upcoming"], offers: [],
      _fixture: true, language: "xx", availability_confidence: "confirmed", genres: [], age_rating: null });
    entryFor(id).pinnedTo = [cascadeId];
    // CAS-1677: the one-agent Watch listing is the selected list's own pool, so pinnedTo alone never renders the
    // synthetic film; add it to the selected list by hand (as CAS-1676/CAS-1667/CAS-1669).
    if(!watchMoods.some(m => m && m.v2)) watchMoods = oamMoodDefaultsNow();
    const mood = watchMoods.find(m => m && m.v2 && m.id === watchMoodSel) || watchMoods.find(m => m && m.v2);
    if(mood) mood.in = [...(mood.in || []), id];
  }, { cascadeId, id: FILM_UPCOMING });
  // CAS-1881: the landing tab depends on the catalogue (pickLandingWatchTab picks Streaming when Cinema is empty,
  // as on CI), and an upcoming film only lists under Cinema — so pin the tab rather than trust the landing.
  await page.evaluate(() => { prefs.sub.clear(); prefs.store.clear(); setWatchTab("in_cinema"); render(); });
  await settleListing(page);
  await expect(page.locator(`#card-${FILM_UPCOMING}`)).toBeVisible();

  await page.evaluate(() => setWatchMineOnly(false));
  await settleListing(page);
  await expect(page.locator(`#card-${FILM_UPCOMING}`)).toBeVisible();
});
