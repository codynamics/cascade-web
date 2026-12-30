// CAS-231: load the SHIPPED engine, in Node, with no browser.
//
// The engine is not a module — it is the one big classic <script> inside index.html, and it is deliberately so
// (the app is one file you can open from disk). That leaves two ways to unit-test it: extract the engine into
// its own file and change what ships, or evaluate the shipped script as-is against a stand-in DOM. This is the
// second, because the first would mean the tests exercise a copy of the engine rather than the engine.
//
// What makes it work: nothing in the engine's DECISIONS touches the DOM. matchesCriteria, watchCount,
// starterPreview, axisCountsNow and the rest are arithmetic over MOVIES. The DOM appears only in the paint and
// wire code that runs alongside them, and that code does not care whether its writes land anywhere — so a
// permissive stub absorbs it and the arithmetic is the real arithmetic, against the real catalogue that the
// build inlined. If the engine ever starts reading a measurement back and deciding on it, this harness will
// notice: the stub answers 0 for every number, so a decision that depends on layout will visibly change.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Every stub node: reads give another stub, calls give another stub, writes are swallowed, and any coercion
// gives 0 or "" instead of throwing.
const node = () => new Proxy(function(){}, {
  get(t, k){
    if(k === "length") return 0;
    if(k === "children") return [];
    if(k === Symbol.iterator) return [][Symbol.iterator].bind([]);
    if(k === Symbol.toPrimitive) return hint => (hint === "string" ? "" : 0);
    if(k === "toString") return () => "";
    if(k === "valueOf") return () => 0;
    if(k === "textContent" || k === "innerHTML" || k === "value" || k === "className") return "";
    if(k === "then") return undefined;                    // must never look like a promise
    return node();
  },
  set(){ return true; },
  apply(){ return node(); },
  has(){ return true; },
  deleteProperty(){ return true; },
});

// CAS-969: localStorageStore lets a test share one backing Map across two loadEngine() calls, simulating
// a page reload (a fresh JS realm, the same on-device storage) — needed to assert "asked at most once per
// version" actually survives a reload, not just a second call within the same load. Optional and unused
// by every existing test, which keeps getting its own private Map exactly as before.
function makeContext(localStorageStore){
  // CAS-1399: visibilityState is a real, mutable value (default "visible", the common case every existing
  // test implicitly ran under) rather than falling through to the permissive node() stub below — the prefs
  // poll's own gate reads it directly, so a test needs to flip it to "hidden" and back for real.
  let docVisibilityState = "visible";
  let docGetElementById = null, docQuerySelector = null;
  const doc = new Proxy({}, {
    get(t, k){
      if(k === "querySelectorAll" || k === "getElementsByClassName" || k === "getElementsByTagName") return () => [];
      if(k === "visibilityState") return docVisibilityState;
      if(k === "getElementById" && docGetElementById) return docGetElementById;   // CAS-1458: a test may override
      if(k === "querySelector" && docQuerySelector) return docQuerySelector;   // CAS-2357: same, for catalogueUIBusy()
      return node();
    },
    set(t, k, v){
      if(k === "visibilityState"){ docVisibilityState = v; return true; }
      if(k === "getElementById"){ docGetElementById = v; return true; }
      if(k === "querySelector"){ docQuerySelector = v; return true; }
      return true;
    },
  });
  const store = localStorageStore || new Map();
  const sessionStore = new Map();
  const ctx = {
    document: doc,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: k => { store.delete(k); },
      clear: () => store.clear(),
      get length(){ return store.size; },
      key: i => [...store.keys()][i] ?? null,
    },
    // CAS-553: the diagnostics panel's `?diag` handling reads/writes sessionStorage at the top level of
    // the engine script (same reasoning as `performance` below, CAS-460) — not browser-only, in reach here.
    sessionStorage: {
      getItem: k => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => { sessionStore.set(k, String(v)); },
      removeItem: k => { sessionStore.delete(k); },
      clear: () => sessionStore.clear(),
      get length(){ return sessionStore.size; },
      key: i => [...sessionStore.keys()][i] ?? null,
    },
    // Quiet: the engine logs its own analytics line on load, and a test run is not the place for it.
    console: { log(){}, warn(){}, error(){}, info(){}, debug(){} },
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: fn => setTimeout(fn, 0),
    cancelAnimationFrame: clearTimeout,
    navigator: { userAgent: "node", language: "en-AU", vibrate(){}, onLine: true },
    // CAS-787: diagReport() (the on-device diagnostics panel) reads screen.orientation for its geometry
    // section — not needed by any decision under test before now, so nothing stubbed it.
    screen: { orientation: { type: "portrait-primary" } },
    // CAS-1175: protocol defaults to matching href/origin (http:) — a test flips it to "capacitor:" to
    // simulate the iPhone app's own location.protocol and assert inviteUrlFor's fallback.
    location: { href: "http://localhost/", search: "", hash: "", pathname: "/", origin: "http://localhost", protocol: "http:" },
    history: { replaceState(){}, pushState(){} },
    matchMedia: () => ({ matches: false, addEventListener(){}, removeEventListener(){}, addListener(){} }),
    getComputedStyle: () => node(),
    CSS: { escape: s => String(s) },
    URLSearchParams, URL, TextEncoder, TextDecoder, structuredClone, crypto,
    // CAS-1241: acctOp's sendOnceWithTimeout now aborts the losing side of its timeout race — the same
    // Node global referenced here, not a sandbox-local copy, so `new AbortController()` inside the engine
    // produces a real AbortSignal a test can assert on with `instanceof` against the outer realm's class.
    AbortController,
    CustomEvent: class { constructor(type, opts){ this.type = type; Object.assign(this, opts || {}); } },
    Event: class { constructor(type){ this.type = type; } },
    MutationObserver: class { observe(){} disconnect(){} takeRecords(){ return []; } },
    IntersectionObserver: class { observe(){} unobserve(){} disconnect(){} },
    ResizeObserver: class { observe(){} unobserve(){} disconnect(){} },
    Image: class { set src(v){} },
    performance,
    addEventListener(){}, removeEventListener(){}, dispatchEvent(){ return true; },
    fetch: () => Promise.reject(new Error("the engine must not need the network")),
    // CAS-782: deleteAgentAsk's own dialog — a test driving the real delete path needs it to always proceed,
    // the same way alert()/scrollTo() below are stubbed rather than left to throw as "not a function".
    alert(){}, confirm(){ return true; }, scrollTo(){}, scrollBy(){}, open(){ return null; },
    innerWidth: 390, innerHeight: 844, devicePixelRatio: 2, scrollY: 0,
  };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx; ctx.top = ctx;
  return ctx;
}

// The engine's top-level `const`/`let` are lexical, exactly as in a browser, so they are not properties of the
// global. Appending the export block INSIDE the same script is what puts them in reach — the same scope the
// engine's own code reads them from, so a test can never accidentally be handed a copy.
// Mutable bindings (flowKind, onbFlow's fields) are exposed through getters so a test always sees live state.
const EXPORTS = `
// CAS-667: window.CascadeAuth is normally set up by the auth module script (a separate <script type="module">
// this harness deliberately does not load, per the file-level comment above — the engine itself never needs
// it directly, only through window.CascadePersistence.accountActive()). Seed the same shape that module sets
// on a guest device so accountActive() has something real to read, and a test can flip it to simulate sign-in.
if(typeof window.CascadeAuth === "undefined"){
  window.CascadeAuth = { enabled:false, client:null, user:null, session:null, status:"guest" };
}
;globalThis.__ENGINE__ = {
  membClassifyPurchase, membBuy, membRestore, membRowActive, membLoadEntitlement, membGateCheck, membEnsureMember, membPriceLine, membFineText, membCtaLabel,
  membPromoApplied, membAccountPlanText, openOnbMembership, openMembership, membShowInviteOnly, membPromoHTML, membOfferHTML, membPriceLineHTML, OB_MEMB_BENEFITS, get membPromoHeld(){ return membPromoHeld; },
  get membEnt(){ return membEnt; }, get membGated(){ return membGated; }, get membLastMessage(){ return membLastMessage; },
  MOVIES, CASCADE, STATUS_LABEL, SHOWABLE_N,
  // CAS-1327: TRACK_MIN is the agent score track's own floor — exported so scripts/scoreable_shim.mjs
  // can hand poc_pipeline.py the catalogue's publication floor straight from the shipped engine instead
  // of a second hard-coded number in Python.
  TRACK_MIN,
  // CAS-1241 Part A: acctFetchKeepalive is the pure cap check the account-sync client's fetch wrapper (the
  // auth module, a separate <script type="module"> this harness doesn't load) calls by name off window —
  // exported directly here since it's a plain top-level function in the classic script, not window-only.
  acctFetchKeepalive,
  // CAS-2204: the landing snapshot's pure sanitiser/packer.
  landingSnapshotSanitize, landingSnapshotPack,
  // CAS-771: filmByMovieId is the exact lookup the bell (realAlertsHTML) and Moving (movingData) use to
  // resolve a stored movie_id string to its catalogue record — exported so the tmdb_id guardrail test can
  // drive the real comparison rather than re-implementing it.
  filmByMovieId: mid => MOVIES.find(x => String(x.tmdb_id) === String(mid)),
  matchesCriteria, countCriteria, watchCount, watchesFilm, matchesTaste, listedBy, listWindowOK,
  // CAS-1268: pairVerdict is the agent style-combination gate matchesCriteria now applies ahead of its
  // own exclude/genre checks — exported so a test can assert "out"/"in"/null directly, the same reason
  // awardsListOK below is exported alongside matchesCriteria rather than only through its combined effect.
  pairVerdict,
  // CAS-1269: the Style screen's own grid engine — stylePairKey/styleGridState/pairGridOwn/pairGridEffective
  // are the per-cell "effective state" rule 7 flags against, and styleGridFlags is that flag list itself —
  // exported so a test can assert the flag function directly against a taste fixture, the same reason
  // pairVerdict is exported alongside matchesCriteria above.
  stylePairKey, styleGridState, pairGridOwn, pairGridEffective, styleGridFlags,
  listedCount, onbShownCount,
  // CAS-780: awardsListOK is listedBy's own extra Awards check (no pre-release exemption, unlike
  // matchesCriteria's) — exported so a test can name it directly as the reason a followed pre-release film
  // misses its listing, rather than re-deriving the same rank comparison inline.
  awardsListOK,
  // CAS-723: inScope is the predicate the "one agent type" invariant is actually about — exported so a test
  // can assert it directly rather than re-deriving it from watchesFilm's combination with matchesTaste.
  inScope,
  // CAS-863: inFindScope/scope are the Find-scope predicates the (now-removed) list editor's own
  // ymFeedList/ymAgentListCount/scopeRows used to sit alongside — those went with the rest of the
  // retired watch-list model; the live Watch screen reads watchScopeRows (exported below) instead.
  inFindScope, scope,
  // CAS-682: taggedOut — the predicate that decides card vs. stub — so a test can assert a stub is really
  // a stub, rather than assuming a watched film demonstrates it.
  // CAS-718: opinionOf alongside it — the verdict key a taggedOut film carries, which watchWatchedSel below
  // is keyed by.
  taggedOut, opinionOf,
  // CAS-718: the Filters sheet's own per-tab state (watchTab/watchWatchedSel/watchGenreOff/watchSearch) and
  // the predicate render() filters through (filmMatchesWatchedFilter) — exported the same way watchGenreOff
  // et al. would be, so a test can drive a tab's Watched/Styles selection directly rather than only through
  // DOM clicks the stub absorbs.
  // CAS-750: raw setter (unlike window.setWatchTab, it never calls render()/jumpToSection — those are wire
  // code the stub absorbs anyway) so a test can drive listingGroups' tab-based order directly.
  get watchTab(){ return watchTab; },
  setWatchTab(v){ watchTab = v; },
  // CAS-1223: watchCinemaStage (the Upcoming/In Cinema split within the "in_cinema" tab) — same raw getter/
  // setter shape as watchTab above, so a test exercising the Cinema tab can choose which half it means
  // rather than silently inheriting the UI's own "Upcoming" default.
  get watchCinemaStage(){ return watchCinemaStage; },
  setWatchCinemaStage(v){ watchCinemaStage = v; },
  watchWatchedSel, watchGenreOff, watchSearch, filmMatchesWatchedFilter, filmMatchesWatchTab,
  // CAS-1284: watchPickedBy (by reference, same convention as watchGenreOff above) — exported so a test
  // can assert a catalogue mood ignores it (Change 1) by setting a real non-"all" value directly.
  watchPickedBy,
  // CAS-1256: filmPassesStylesOff is the Mood/Filters Styles-off predicate itself (a film shows when ANY
  // of its styles is switched on, matching the agent rule CAS-1147 set) — exported so a test can assert
  // it directly rather than only through watchVisibleRows()'s combined filter chain.
  filmPassesStylesOff,
  // CAS-1234: watchBadgeSel (by reference, same convention as watchWatchedSel/watchGenreOff above) plus the
  // predicate render() filters through and the sheet's own option list (icon/label come from TENT_BADGE,
  // already exported below — BADGE_FILTER_OPTS carries only the key and its live descriptor), so a test can
  // drive a Badges selection directly and assert both the real filter and the printed percentage.
  watchBadgeSel, filmMatchesBadgeFilter, BADGE_FILTER_OPTS,
  toggleWatchBadge: (key) => window.toggleWatchBadge(key),
  clearAllWatchBadge: () => window.clearAllWatchBadge(),
  // CAS-1329: watchGroupHeading (the heading render() builds for a group's status key) and
  // WATCH_TAB_OWN_STANDING (filmMatchesWatchTab's own standing table) — exported so a test can assert the
  // heading text without scraping the DOM the stub swallows.
  watchGroupHeading, WATCH_TAB_OWN_STANDING,
  // CAS-1301: watchStageStopsNow/watchStageCountFor (CAS-1223's stage-strip count, aimed at a
  // stop through the same watchVisibleRows() pipeline the listing itself uses) plus watchGroupRows (CAS-1301's
  // shared row-to-group test the button and the section heading both key off) — exported so a test can
  // assert the count agrees with a section's own heading directly, rather than trusting that both read the
  // same pipeline.
  watchStageStopsNow, watchStageCountFor, watchVisibleRows, watchGroupRows,
  // CAS-1180: watchHeldOpen (CAS-752's held-this-visit set, by reference like watchGenreOff above) and
  // watchSearchRows (the search box's own wider, tab/filter-ignoring row set, Part D) — exported so a test
  // can clear the hold directly and assert the real search behaviour rather than re-deriving either.
  watchHeldOpen, watchSearchRows,
  // CAS-793: watchAgentOff (CAS-720's own "Agents to include" state, by reference — CAS-1223 made it one
  // shared Set rather than per-tab) and toggleWatchAgent (its wire mutator, wrapped like toggleFilmOpt
  // below) — so a test can drive a real untick through the real function and assert watchScopeRows' owner-
  // based filter honours it.
  watchAgentOff, toggleWatchAgent: (id) => window.toggleWatchAgent(id),
  // CAS-863: WATCH_STEPS is the watched-verdict ramp the Watch On panel renders — unrelated to the retired
  // watch-list model despite once sitting next to it. YM_SVC/ymSvcOn/ymSvcToggle/ymSvcSetAll/ymWatchedOn/
  // leInnerHTML/leComputeCounts all went with that model.
  WATCH_STEPS,
  // CAS-1201: ANSWER_VALUES is listed by hand rather than derived from WATCH_STEPS (declared too late in
  // the file to reach from there) — exported so a test can assert the two never drift apart.
  ANSWER_VALUES,
  normCascade, showable, primaryStatus, inCinemaWindow, isEstimated, deriveStatus, isUpcoming,
  // CAS-1286: passesTasteBase is the account-level Language gate (CAS-560) — exported alongside showable
  // above so a test can build the same pool a catalogue mood's own fix now filters through.
  passesTasteBase,
  // CAS-608: exported so a fixture-based test can assert this agrees with poc_pipeline.py's
  // _offerless_window directly, rather than only indirectly through deriveStatus.
  offerlessWindow,
  // CAS-255: the my-services scope and the stage dates are both places the app makes a claim about what you
  // can watch and when, so the QA gate needs to reach them the same way the listing does.
  prefs, servicesPicked, matchesServices, scopeOf, anyScope, HOME_KEYS,
  // CAS-1095: onChipToggle is the real wire chokepoint a ⚙️ service-chip tap goes through — exported so a
  // test can drive an actual service toggle through the real function and assert the acctOp update it
  // issues, rather than poking prefs.sub by hand.
  onChipToggle,
  // CAS-1053 AC4: watchMineOnlyOn (the "Show only available on my services" per-tab switch) and
  // watchMineOnlyEmptyKind (the pure loading-vs-dead-end decision behind the Watch list's mineOnly empty
  // state) — exported so a test can assert the loading state wins while user_prefs hasn't loaded, without
  // parsing the rendered HTML the DOM stub swallows.
  watchMineOnlyOn, watchMineOnlyEmptyKind,
  svcCanon, svcName, SVC_LEAD, myService,
  // CAS-1124: serviceAdvice/svcAdviceFilms are the Service analysis screen's own arithmetic (headline
  // total/coverage, "worth adding" ranking) — exported so a test can drive them against a controlled
  // population rather than the DOM they normally render into.
  serviceAdvice, svcAdviceFilms,
  SUB_SERVICES, STORE_SERVICES, stageDate, curSlot, cinemaState, EST_OFFSET,
  // CAS-1232: TODAY exposed as a getter (was a plain value) so setToday's reassignment is visible
  // to a caller reading it back; setToday is the same clock-advance a real device's pollCatalogue
  // does (advanceClock: reassign TODAY, re-derive every film's status, drop the compute caches) —
  // scripts/scoreable_shim.mjs uses it to judge scoreability as of an explicit date instead of this
  // process's own wall clock.
  get TODAY(){ return TODAY; },
  setToday(v){ TODAY = v; rederiveStatuses(); invalidateComputeCaches(); },
  inCinemaRun, CINEMA_RUN_DAYS, LISTING_ORDER, orderFor, listingOrder,
  // CAS-702: the one default-sort constant, and the raw comparator dispatch, so a test can assert the
  // rendered order against an independently-run comparator rather than re-deriving sortForKey's branches.
  DEFAULT_SORT, sortForKey,
  fmtDay, fmtDate, bandHTML, releasedLabelOf, windowsLineHTML, savingsHTML,
  // CAS-1119: cardTopHTML is the expanded card's whole "about this film" block (poster..director/cast),
  // shared verbatim with filmPageHTML (the invite/share-link page) — exported together so a test can assert
  // the invite page's rendered top literally contains the same cardTopHTML(m) output, not a re-derived copy.
  cardTopHTML, filmPageHTML,
  // CAS-1389: cardHTML/stubHTML — the expanded card and the condensed watched-row render — exported so a
  // test can assert the watch-next star renders on one and not the other, directly off their own output.
  cardHTML, stubHTML,
  inferredScale, inferScaleWhy, budgetCell, moneyRowHTML, SCALE_INFER_MIN_PEERS, popOf, scaleTier,
  // CAS-1234: TENT_BADGE is scaleTier's own icon/label lookup (the card badge's exact source) — exported so
  // a test can assert the Badges sheet section names the same icon/label scaleTier(m) implies.
  TENT_BADGE,
  // CAS-742: the two catalogue-derived compute-once caches, exposed by reference (Map, never reassigned) so
  // a test can assert their .size directly, plus the one function that clears both — the real invalidation
  // point wired into the catalogue swap.
  _scaleInferCache, _awardRankCache, invalidateComputeCaches,
  agentWindow, winOn, subOn, winSubs, ALERT_SHORT, ALERT_MOMENT,
  alertLive, reachableRows, liveAlerts, drawWatchLanes,
  // CAS-847: accountAlertKeysOn is the account-wide Notify answer the Upcoming lozenge now reads (via
  // upcomingCapLabel) instead of always saying "Upcoming" — exported alongside it so a test can drive the
  // sub-switches directly rather than only asserting the label they produce.
  accountAlertKeysOn, upcomingCapLabel,
  selScaleMatch, voteReadout, critScoreReadout, scaleReadout,
  // CAS-920: critScore (the one recorded critics figure, now Watchmode's wm_critic_score) so a test can
  // assert it independently rather than re-deriving it from wmQScore's output alone.
  critScore, sortMoviesBy, ratingOf,
  // CAS-1264: SORT_OPTS/PRE_RELEASE_SORTS so a test can assert the You-score sort option and its
  // pre-release eligibility directly, the same way it drives sortMoviesBy itself.
  SORT_OPTS, PRE_RELEASE_SORTS,
  // CAS-695: the Cascade score's own basis switch (cascadeScore/cascadeScoreSourcesText, dispatching on
  // isPreRelease) and the buzz-percentile accessor it used to dispatch to before CAS-919 — exported
  // independently so a test can assert each stage rather than only the combined qScoreHTML output.
  // CAS-722 retired budgetPctlOf itself (budget left the score); CINEMA_BUDGET_VALS/CINEMA_BUDGET_MIN
  // survive — CAS-724's legacyMissionFloorDefault still reads them for a cinema agent's one-time
  // scoreFloor migration.
  cascadeScore, cascadeScoreSourcesText, isPreRelease, buzzPctlOf, pctRankOf,
  // CAS-1251: tasteProfile/tasteMatch are the taste-profile calculation (style leans and a Match number,
  // built from the verdict sets above and cascadeScore) — exported directly so a test can call them without
  // a real account store or a real catalogue of verdicts. CAS-1254: matchBadgeHTML is the Match badge's own
  // render, exported so a test can assert its certainty class/bars directly. CAS-1293: youScore is the pure
  // You-v3 arithmetic behind tasteMatch, exported so a test can assert it directly against the ticket's own
  // worked fixtures.
  tasteProfile, tasteMatch, youScore, matchBadgeHTML, publicLozengeHTML, tasteStyleMapData, creditsHTML,
  // CAS-1337: the v2 "one agent" engine — oneScore/oneScoreParts (single score + its per-combo
  // breakdown), barAdvice/topPct (the agent's own raise/lower suggestion and share-of-catalogue line),
  // and oneAgentAlerts (the per-style alert switch CAS-1343's monitor gating calls) — exported so a test
  // can drive each directly against a fixture criteria object, the same convention youScore above uses.
  // oneComboAdj (the per-combo learned number, with no override applied) is exported alongside them so a
  // CAS-1340 test can pin a fixture's learned value directly rather than only through oneScoreParts' blend.
  // CAS-2108: how well Cascade knows you.
  knowsYouCompute, knowsYouLevel, knowsYouCommonPairs, knowsYou,
  // CAS-2102: Gem for you.
  gemIdsIn, gemRefresh, gemTagHTML,
  // CAS-2110: Train Cascade.
  trainSelect, trainSlots, trainEligible, trainState, trainAvailable, trainOpen, trainAdoptView, trainBannerHTML, trainCtx,
  // CAS-2106: Never genres.
  genresNever, genreIsNever, filmHasNeverGenre, genresNeverClearUsed,
  oneScore, oneScoreParts, barAdvice, oneTopPct, oneAgentAlerts, oneComboAdj, oneComboValue, mainOtherCombos,
  // CAS-1351: oneBarForTopPct is oneTopPct's own inverse (a share picked on the setup/Agent/slider screens
  // back to the score it stores) — exported alongside oneTopPct so a test can assert the round-trip directly.
  oneBarForTopPct,
  // CAS-1339: oneAgentCriteria is the account's one v2 agent lookup barAdvice/oneScore/oneScoreParts
  // already fall back to — exported directly so a test can assert the v2/non-v2 gate itself.
  oneAgentCriteria,
  // CAS-1479: Taste recommendations (engine side) — applied values, day-one seed, per-genre apply/skip.
  tasteSeedApplied, tasteRecs, oneAppliedPoints, updateAgentNavDot, adjActivity, adjShownCount, adjHasNew, adjRecordToday, adjLearnedNow, get adjHist(){ return adjHist; }, set adjHist(v){ adjHist=v; }, get tasteSeenAdj(){ return tasteSeenAdj; }, set tasteSeenAdj(v){ tasteSeenAdj=v; },
  // CAS-1338: oneScoreBoxHTML/oneScoreTextHTML are the v2 agent's single score box (collapsed card) and
  // its expanded-card sentence companion — exported so a test can assert their markup directly, the same
  // convention matchBadgeHTML/publicLozengeHTML above use.
  oneScoreBoxHTML, oneScoreTextHTML, oneProvenanceHTML,
  // CAS-1339: the Agent screen's own pure building blocks — row order, per-style film counts, the score-
  // strip fill rule, and each section's render (row/open-body/suggestion/alerts) — exported so a test can
  // assert each directly, the same convention oneScoreBoxHTML above uses. The wire mutators (toggle/drag/
  // release/suggestion/alert) are window-assigned, wrapped the same way toggleFilmOpt elsewhere in this file
  // is, so a test can drive a real edit through the real function rather than poking criteria by hand.
  oneAgentShortName, oaBar, oaBoxPct, oaBoxesHTML, oaComputeOrder, oaOrder, oaFilmCounts,
  tasteRatedTitles, oaGenres, oaShowAlertOn, oaToggleShowAlert, oaShowsOnlyGenre,
  oaOwnLists, oaGenreLists, oaUsedGenres, oaComputeUnused, oaAlertDotsHTML, oaSuggestionHTML, oaAlertsHTML, oaOpenBodyHTML, oaRowHTML, renderOneAgentScreen,
  // CAS-1351: the share-based boxes (setup scores step/Agent rows/open slider) — exported alongside the
  // CAS-1339 raw-score ones above (still used, unchanged, by the CAS-1341 mood sheet) so a test can assert
  // the share fill/label rule directly.
  ONE_AGENT_SHARE_BRACKETS, oaShareBoxPct, oaShareLabel, oaShareBoxesHTML,
  get oaOpenStyle(){ return oaOpenStyle; },
  get oaOrderSnapshot(){ return oaOrderSnapshot; },
  oaToggleStyle: (style) => window.oaToggleStyle(style),
  oaOnDrag: (input) => window.oaOnDrag(input),
  oaOnRelease: (input) => window.oaOnRelease(input),
  // CAS-1367: the row's own tick (on/off) and the shared turn-on rule (restore lastBar, else score 80) that
  // it shares with Find's "Turn <Genre> on" button — exported the same way the other wire mutators above are.
  oaToggleStyleOn: (style) => window.oaToggleStyleOn(style),
  oaTurnStyleOn,
  oaApplySuggestion: (style, to) => window.oaApplySuggestion(style, to),
  oaDismissSuggestion: (style) => window.oaDismissSuggestion(style),
  // CAS-1345 Part 5: the suggestion callout's own collapsed/open state, same get/wrap pair oaOpenStyle and
  // oaToggleStyle just above use.
  get oaSuggestionOpen(){ return oaSuggestionOpen; },
  oaToggleSuggestion: () => window.oaToggleSuggestion(),
  oaToggleAlert: (style, win) => window.oaToggleAlert(style, win),
  // CAS-1369: the ♥ toggle — window-assigned, wrapped the same way the other wire mutators above are.
  oaToggleFav: (style) => window.oaToggleFav(style),
  // CAS-1340: Score adjustments section — the pure building blocks (combo enumeration/sort, bar/value/row
  // HTML, the nav-dot question) exported directly, the wire mutators window-assigned, the same two
  // conventions CAS-1339's own exports just above use. verdictAt is exposed by reference (same convention
  // the watched Set uses) so a fixture can seed deterministic "verdict newer than seenAdjAt" timestamps
  // without waiting on real wall-clock gaps between two Date.now() calls.
  oaComboStats, oaComboSort, oaComboMag, oaComboFilms, oaChangeHistory, oaChangedGenres, oaChangeLogHTML, oaAlertNoteHTML,
  oaFmtPoints, oaTrackPct, oaComboMarkShare, oaComboStepsHTML, oaComboNearestStep, oaAlertsOn, oaVerdictCounts, ALL_GENRES, oaComboValueHTML, oaOverrideLeftHTML,
  oaComboRowHTML, oaAdjustSectionHTML, updateAgentNavDot,
  verdictAt,
  get oaShowAllAdj(){ return oaShowAllAdj; },
  get oaComboFilmsClosed(){ return oaComboFilmsClosed; },
  oaToggleComboFilms: (key) => window.oaToggleComboFilms(key),
  oaToggleShowAllAdj: () => window.oaToggleShowAllAdj(),
  oaUseLearned: (key) => window.oaUseLearned(key),
  oaMarkSeenAdjusted: (style) => window.oaMarkSeenAdjusted(style),
  oaComboStep: (btn) => window.oaComboStep(btn),
  // CAS-1289: renderStyleMapSection is the Style map card's own render, and tasteSelPrimary/tasteSelOther
  // (module-level lets, same reassignment pattern as watchTab above) are the cell it's currently showing
  // detail for -- exported through getters/setters so a test can seed a stale selection (left over from a
  // different account's profile, the admit_shim crash this ticket fixes) and assert the render survives it.
  renderStyleMapSection,
  get tasteSelPrimary(){ return tasteSelPrimary; },
  get tasteSelOther(){ return tasteSelOther; },
  setTasteSel(primary, other){ tasteSelPrimary = primary; tasteSelOther = other; },
  // CAS-1269: tasteLeanWords is tasteDetailHTML's own lean-to-words mapping, pulled out so the Style
  // screen's suggestions panel and cell detail use the exact same wording — exported so a test can assert
  // it directly.
  tasteLeanWords,
  // CAS-919: wmQScoreSourcesText is wmQScore's own text, exported so a test can assert the blended
  // cascadeScoreSourcesText's Watchmode half directly.
  wmQScoreSourcesText,
  // CAS-919: wmQScore/wmCascadeScore are cascadeScore's own Watchmode basis, exported the same way so a
  // test can assert each stage directly rather than only the rendered row. WM_SCALE/wmScaled are the
  // frozen piecewise-linear map wmQScore runs its raw mean through, and scoresRowHTML is the card's own
  // People/Critics render — all exported so a test can assert each directly rather than only the rendered
  // card.
  wmQScore, wmCascadeScore, WM_SCALE, wmScaled, scoresRowHTML,
  // CAS-907: the Watchmode-sourced mirror of the buzz chain (WM_BUZZ_POP_VALS/wmBuzzPctlOf/wmReleasedScoreVals/
  // wmCinemaScore) that wmCascadeScore's pre-release/blended branches call — exported independently so a
  // test can assert each stage rather than only wmCascadeScore's combined output.
  WM_BUZZ_POP_VALS, wmBuzzPctlOf, wmReleasedScoreVals, wmCinemaScore,
  BUZZ_POP_VALS, CINEMA_BUDGET_VALS, CINEMA_BUDGET_MIN,
  // CAS-703: the Target score hard gate's own held-back count, so a test can assert it against the set it
  // claims to describe without re-deriving it from stepCountLine's HTML output.
  scoreHeldBackCount,
  // CAS-686: the per-film predicate that decides which condensed-card stats row shows (r-scores vs
  // r-cinfo), so a test can assert the row choice directly rather than re-deriving the three-source rule.
  condensedShowsScores,
  SCALE_REF, BUZZ_STOPS, VOTE_REF, CRIT_MARKS, AWARD_STOPS, awardRank, parseAwards,
  // CAS-678: the one popularity ladder — its cohort gate, its cuts, the per-film stop it computes, and
  // Landmark's own (unchanged) predicate, so a test can assert the badge/dial/cohort/Landmark relationships
  // directly rather than re-deriving them from scaleTier() alone.
  isLandmark, inLadderCohort, buzzStop, buzzBandOf, BUZZ_CUTS, BUZZ_PCTL, BUZZ_KEY,
  AGE_LEVELS, ONB_GENRES, LANG_OPTS, GENRE_COUNT,
  YEARS_STOPS, YEARS_STOP_POS, yearsForPos, posForYears, yearsCutoff, releasedSince,
  yearsFromLegacy, yearsLabel, yearsReadout, flowYearsBack, baseYearsBack, yearOf,
  MIN_INITIAL_MATCHES, autoRelaxBar, barDialSnapshot,
  STARTERS, starterPreview, starterCount, starterAgentName, starterWatch, RECOMMENDED_FOR,
  AGENT_WINDOWS, agentWindows, watchToStatuses, listToStatuses, migrateWatch,
  MISSION_DIALS, MISSION_DIALS_USED, missionRest, missionKind, laneCrit,
  axisCountsNow, genreCountsNow,
  onbApply, onbCount, pickStarter, flowStart, flowStop, FLOWS, stepSkipped,
  // CAS-1080: the v2 onboarding answers default and its four-agent generator, plus the shared
  // reveal-time cap they solve against — exported so a test can build a real onboarding roster
  // from a fixed answer set and assert watchCount() against the cap directly.
  onbAnswersV2Default, buildOnbAgentsV2, ONB_AGENT_CAP_V2,
  // CAS-1179: onbAgentRevealHTML is the onboarding reveal step's own render — exported so a test can
  // assert the Massive Movies agent's cinemaReleaseOnly flag never surfaces there as text, rather than
  // only asserting the flag's value on the built agent.
  onbAgentRevealHTML,
  // CAS-1157: the cinema/rent-to-Where&when mapping the v2_cinema/v2_rent/v2_done wire code calls, and the
  // draft-discard reset that also carries the derived windows away with the rest of the draft — exported
  // directly so a test can drive the same function the flow itself calls.
  onbApplyWatchPrefsV2, discardOnbDraft,
  // CAS-1099: membCompleteNewMembership is the one complete_membership() RPC chokepoint a brand-new,
  // signed-out signup drives — exported so a test can call it directly against a stubbed CascadeAuth.client,
  // the same convention CascadePersistence's own write seams use. membNeedsEmail/membStart/membStartWork are
  // window-assigned (or plain) wire code alongside it; onbDraftModeOn is reassigned wholesale by flowStart/
  // flowStop/membCompleteNewMembership, so it's exposed through a getter/setter like flowKind elsewhere here.
  membCompleteNewMembership, membNeedsEmail, membPromoApply,
  // CAS-2075: a test shortens the bounded waits instead of sleeping for the real 15s / 30s.
  setMembWaits(fanoutMs, rpcMs){ membFanoutWaitMs=fanoutMs; membRpcWaitMs=rpcMs; },
  get onbDraftModeOn(){ return onbDraftModeOn; },
  setOnbDraftModeOn(v){ onbDraftModeOn=!!v; },
  get onbMembershipInFlight(){ return onbMembershipInFlight; },
  // CAS-1174: a test drives the email-submitted-but-code-not-yet-verified window directly (the same
  // flag membStart() sets before continueWithEmail() and membCompleteNewMembership() clears once
  // complete_membership() resolves), rather than only being able to read it.
  setOnbMembershipInFlight(v){ onbMembershipInFlight=!!v; },
  // CAS-1099: tasteBase is reassigned wholesale in more places than loadUserPrefs now (flowStart()'s own
  // leftover-draft reset) — exposed through a getter, like watchPrefs/notifyPrefs below, so a test sees
  // the CURRENT binding even across a reassignment, not a snapshot frozen at load time.
  get tasteBase(){ return tasteBase; },
  cascades,
  // CAS-1549: the first run's own draft + commit, driven by qa/sim/build_account.mjs. oafState is reassigned
  // wholesale by oafOpen, so it is set through a setter; oneAgentBuildDraft/oneAgentCommit are the app's own.
  oneAgentBuildDraft, oneAgentCommit, ONE_AGENT_SETUP_STYLES, oamMigrateReleasesV5,
  setOafState(v){ oafState = v; },
  // CAS-2076: the held guest draft, and the sign-in arrival that must not restart onboarding while it is held.
  get oafPendingDraft(){ return oafPendingDraft; }, setOafPendingDraft(v){ oafPendingDraft = v; },
  afterSignIn, get flowOn(){ return flowOn; }, oafIsOpen,
  // CAS-2355: the first-run flow's own entry, Continue and answers, for the sign-out / sign-up gate test.
  oafOpen: o => window.oafOpen(o), oafGoContinue: () => window.oafGoContinue(), oafBlocked, get oafState(){ return oafState; }, membStartWork,
  cascadeToRow: c => window.CascadeShape.cascadeToRow(c),
  get onbFlow(){ return onbFlow; },
  get flowKind(){ return flowKind; },
  setFlowKind(k){ flowKind = k; },
  // CAS-863: activeIds is what the live listing (watchScopeRows) and the empty state (emptyResultsHTML)
  // both read — seeded straight from the agents themselves now that the watch-list model (and the list
  // editor's own ymCascOff/ymCascToggle/leOpen scratch state) is retired.
  emptyResultsHTML,
  get activeIds(){ return activeIds; },
  // CAS-1222: activeId/setActive — the single-select chokepoint itself, and the id it leaves selected —
  // exported so a test can drive a real selection and assert the view-field push it issues, rather than
  // only reading the resulting array.
  get activeId(){ return activeId; },
  setActive,
  // CAS-1222: agentState (the onboarding invite draft, cascade_agent before this ticket) — a plain mutable
  // object, never reassigned, exported by reference like cascades elsewhere in this file.
  // tutorialSeen/markTutorialSeen are plain top-level functions, exported directly like reviewPromptEligible
  // and friends below.
  agentState, tutorialSeen, markTutorialSeen,
  // CAS-1534: the tutorial banner's decision, its seen-map writers, and the map itself.
  tutBannerDecide, tutMarkPlayed, tutAdoptSeen, rnudgeDecide, rnudgeCardHTML, knowsYouSync, knowsAdopt, rnudgeRatingsCount, rnudgeBestAdjustment, RNUDGE_MIN_PTS, TOURS, get tutSeenMap(){ return tutSeenMap; },
  // CAS-667: movingData is wire-adjacent (it reads window.CascadePersistence.accountActive()) but its
  // row-selection arithmetic is exactly the kind of decision this harness exists to test. realAlerts and
  // firstFound are exposed by reference (mutated via push, never reassigned, in test use) so a test can seed
  // the ledger; CascadeAuth is exposed the same way so a test can flip a device between guest and signed-in
  // by setting .enabled/.client/.session, exactly as the real sign-in path does.
  movingData, realAlerts, firstFound, watched,
  // CAS-1535: movingIsNewMoment (New vs Changed) and oamVisibleRows (the v2 list pipeline the catch-up shim
  // replays - monitor/catchup_shim.mjs) are exported so a test and the shim reach the shipped functions.
  movingIsNewMoment, oamVisibleRows,
  // CAS-742: isNewFound is the decision this ticket moved onto the account (admittedAtFor, read off
  // agent_films.admitted_at) rather than the device-local firstFound stamp above — exported so a test can
  // assert the derived answer directly instead of re-deriving daysSince/admittedAtFor by hand.
  isNewFound, admittedAtFor,
  // CAS-783: NEW_DAYS (already used above by isNewFound) and FIRST_FOUND_PRUNE_DAYS (the date-based bound
  // that replaced the old on-exit-from-found delete) — exported so a test can pick dates relative to the
  // real horizon rather than hard-coding a day count that could silently drift from the engine's own.
  NEW_DAYS, FIRST_FOUND_PRUNE_DAYS,
  // CAS-846: isRecent is the "recent window" decision the status pill glow reads — exported so a test can
  // assert its NEW_DAYS boundary directly instead of re-deriving daysSince/primaryStatus by hand.
  isRecent,
  // CAS-738: the other five watched-film verdict sets, exposed by reference like watched above —
  // a test needs to seed/restore all of them to exercise filmRows()/applyFilmRows() without leaking
  // state into later tests, since applyFilmRows() rebuilds every one of them from scratch.
  disliked, indifferent, blocked, wowed, enjoyed,
  get movingReady(){ return movingReady; },
  setMovingReady(v){ movingReady = v; },
  get CascadeAuth(){ return window.CascadeAuth; },
  // CAS-670: movingData/renderMovingScreen's guest branch now keys off localStorage's cascade_had_account,
  // not accountActive() — exposing the stub localStorage (already the engine's own global) lets a test drive
  // that key directly instead of only being able to flip the (now branch-irrelevant) CascadeAuth fields.
  localStorage,
  // CAS-1119: the stub global itself (window === globalThis in this sandbox, same object as ctx in
  // makeContext) — exposed the same way localStorage is above, so a test can stub window.open and assert a
  // CTA like filmPageCta actually called it, rather than only checking it didn't throw.
  window,
  // CAS-1119: filmPageCta is the invite/film page's one action — exported directly (it's window.filmPageCta,
  // a plain global function) so a test can call it and assert the window.open it makes.
  filmPageCta: (...args) => window.filmPageCta(...args),
  // CAS-668: the badge/list agreement — movingWindowRows is the one recipe both renderMovingScreen and
  // movingUnseenCount filter through, movingBadgeWindow is which window applies right now (live if Moving
  // is open, predicted — always "today", CAS-1197 — if it's not), and openMovingScreen/closeMovingScreen/
  // setMovingWindow are the real wire code (DOM reads/writes absorbed by the stub, exactly like the rest of
  // this file's wire calls).
  movingWindowRows, movingUnseenCount, movingBadgeWindow, movingInWindow,
  // CAS-1237: movingAgeText/sydneyDaysAgo are the Sydney-calendar-day age test, and
  // movingChipLabel/movingRowGroups are the reminder-chip wording and the consecutive-run grouping
  // behind the Alerts why-line — all pure, exported so a test can assert them without parsing
  // renderMovingScreen's DOM. catalogueHeaderDate/sydneyYMD are the same Sydney-calendar-date
  // conversion applied to the header's freshness label.
  movingAgeText, sydneyDaysAgo, movingChipLabel, movingRowGroups, agentHeadingHTML, catalogueHeaderDate, sydneyYMD,
  // CAS-848: movingLanes is the pure per-agent grouping/ranking step renderMovingScreen paints from — a
  // test can assert lane order/membership without parsing the rendered HTML.
  // CAS-852: movingWindowRank is the per-row ladder position movingLanes now sorts by ahead of newest-
  // first, and movingLedgerTruncated is the 200-row-cap predicate behind the (DOM-only) truncation notice —
  // both exported so a test can assert them directly.
  movingLanes, movingWindowRank, movingLedgerTruncated,
  // CAS-869: movingSections is the MAJOR (status) grouping layer above movingLanes — one section per
  // LISTING_ORDER status holding that status's own lanes — exported so a test can assert section order/
  // membership/emptiness without parsing renderMovingScreen's HTML.
  movingSections,
  MOVING_WINDOWS, movingSeen,
  // CAS-858: MOVING_EMPTY_NO_OWNER_COPY is the empty-state copy shown when a window's entries were all
  // dropped for having no owning agent, and movingEmptyCopy is the pure decision between it and the
  // generic MOVING_EMPTY_COPY — both exported so a test can assert the choice directly instead of
  // parsing renderMovingScreen's DOM-only write.
  MOVING_EMPTY_NO_OWNER_COPY, MOVING_EMPTY_COPY, movingEmptyCopy,
  // CAS-670 AC2/AC4: renderMovingScreen is wire code (its DOM write is absorbed by the stub) but its early
  // return on the loading-state guard is a real decision — whether it marks any row seen — so a test needs
  // to call the real function rather than re-deriving the guard.
  renderMovingScreen: () => window.renderMovingScreen(),
  get movingWindow(){ return movingWindow; },
  get movingIsOpen(){ return movingIsOpen; },
  openMovingScreen: () => window.openMovingScreen(),
  closeMovingScreen: () => window.closeMovingScreen(),
  setMovingWindow: (key) => window.setMovingWindow(key),
  // CAS-662: the listing's own group partition — pure over a rows set and an active agent, no DOM, so it is
  // exactly the "decision" half of render() this harness exists to test independent of the paint half.
  listingGroups,
  // CAS-793: filmOwnerCascade/filmOwnerOrder/splitByOwner/watchScopeRows are all pure over cascades/notify/
  // MOVIES, exactly like listingGroups above — exported so a test can drive the single CAS-709 global-owner
  // lookup directly rather than scraping rendered headings. agentChipHTML is the
  // one DOM-free render helper worth exporting here too, so a test can assert the chip's own name/HTML.
  filmOwnerCascade, filmOwnerOrder, splitByOwner, watchScopeRows, agentChipHTML,
  // CAS-1226: filmInWatchRows (fastPatchFindRow's own single-card membership test, same agent-off rule as
  // watchScopeRows applied per-film) — exported so a test can assert the two agree rather than only testing
  // watchScopeRows and trusting the comment that says they match. watchTopAgentsRanked is renderWatchTop's
  // own agent order with the "+N more" overflow slice gone — exported so a test can assert "every agent
  // shows" without the DOM write the harness below can't capture. watchFiltersActiveCount is the Filters
  // badge's own count, pulled out of renderWatchSheet for the same DOM-write reason — a test can assert
  // switching an agent off no longer moves it.
  filmInWatchRows, watchTopAgentsRanked, watchFiltersActiveCount,
  // CAS-819: listingGroups reads sortPicked (the Watch bar's own #sort control) — exposed through a
  // get/set-over-a-let shape so a test can drive it the way #sort's own onchange does. ymSort itself
  // (Your Movies' own sort control) went with the rest of the retired watch-list model in CAS-863.
  get sortPicked(){ return sortPicked; },
  setSortPicked(v){ sortPicked = v; },
  // CAS-1181: PICKER_KINDS exposes the Watch sort popover's own pick(key) so a test can drive a sort change
  // the same way a real pick does. watchSortActiveKey is the pure function syncSortCtl's tooltip paints
  // from. CAS-1247: the visible two-way switch (watchSortSwitchHalves) is retired along with the switch.
  PICKER_KINDS, watchSortActiveKey,
  // CAS-613: auto-notify's own decision surface. recomputeFound is the wire-adjacent entry point (it reads
  // cascades/MOVIES and writes notify), exposed the same way movingData is above; notify/entryFor let a test
  // seed and read the per-film arming state directly; watchPrefs is exposed through a getter/setter (like
  // flowKind) because the engine REASSIGNS the binding wholesale on load/sync, not just its contents.
  recomputeFound, notify, entryFor, watchLevelsFor, WATCH_LEVEL_KEYS,
  // CAS-741: notifyPrefs (reassigned wholesale on load, so exposed through a getter like watchPrefs/flowKind
  // below) — so a test can seed/read the exact state the notify_prefs load-gate operates over.
  get notifyPrefs(){ return notifyPrefs; },
  // CAS-731: placementSplitHTML (the Mission mirror's placement split) and filmNotifyState (the Watch On
  // value it now counts by) — exported so a test can assert the parts sum to the headline directly, rather
  // than scraping the rendered string.
  placementSplitHTML, filmNotifyState, windowUsable,
  // CAS-1081: windowArmed (a marker above 100 reads as Never, display-only — windowUsable itself, and
  // therefore admission, is untouched) and agentCascadeSumHTML (the SCORE row it feeds — shared by the
  // onboarding reveal/done step, the agent editor and the Agents list) — exported so a test can assert
  // the rendered row directly rather than re-deriving the >100 case by hand.
  windowArmed, agentCascadeSumHTML,
  // CAS-728: cascSigOf/agentFloor are what recomputeFound's own sticky-admission re-evaluation reads to
  // decide whether an agent has changed and what its current floor is — exported so a test can compute the
  // exact signature/floor a seeded agent_films row should carry, rather than guessing at internal state.
  cascSigOf, agentFloor,
  // CAS-1198: newlyAddedCount, exported so a test can assert the agent's "N new" count is untouched by
  // toggling alertsOn (AC3) rather than re-deriving it by hand.
  newlyAddedCount,
  // CAS-1097: earnedWindowForScore/autoPlacementFor/autoPlacementForAdmission are recomputeFound's own
  // Watch-On placement arithmetic, extracted into standalone pure functions so the monitor's
  // placement_shim.mjs can ask the exact same question (a frozen admission_score -> the window it earns,
  // carried forward to the film's current standing) through this same harness, rather than a second,
  // hand-ported copy — the CAS-825 lesson applied to placement, not just admission.
  earnedWindowForScore, autoPlacementFor, autoPlacementForAdmission,
  // CAS-1113: setAgentScore is the one real mutator a user-driven score edit goes through now (it also
  // clears the *Defaulted provenance flag normCascade's own guess sets) — exported so a test can drive a
  // genuine edit through the real function rather than poking c.watchMarkers by hand. Replaces the retired
  // per-window setWatchMarker.
  setAgentScore,
  // CAS-726: filmWatchSource is the provenance read the round-trip test asserts against directly;
  // toggleFilmOpt is wire code (window-assigned, like ymCascToggle above) — a test drives a manual
  // tick through the real function rather than poking notify[id].wins by hand.
  filmWatchSource,
  toggleFilmOpt: (id, key) => window.toggleFilmOpt(id, key),
  // CAS-788: setOpinion is wire code too (window-assigned, same pattern as toggleFilmOpt above) — a
  // test drives a real Watched/"not for me" verdict through it rather than poking watched/blocked by hand.
  setOpinion: (id, kind) => window.setOpinion(id, kind),
  // CAS-1196: pickNever is wire code too (window-assigned, same pattern as toggleFilmOpt/setOpinion
  // above). filmRouteId/openFilmPage/applyPendingAnswer are plain functions, in reach directly — a
  // test drives the alert email's answer-param landing (applyPendingAnswer) through the real
  // function, setting pendingAnswer/location.hash first via the setter/live reference below, exactly
  // the two things boot itself reads before calling it.
  pickNever: (id) => window.pickNever(id),
  filmRouteId, openFilmPage, applyPendingAnswer, watchStepsSegmentsHTML,
  setPendingAnswer(v){ pendingAnswer = v; },
  // CAS-1536: the "From your email" batch view - the link parser, the pending/apply pair, the filtered view's
  // pure row/controls builders, To decide, and the answer write. Mutable bindings go through getters/setters.
  parseBatchLink, applyPendingBatch, BATCH_UUID_RE, BATCH_ANSWER_KEYS,
  get pendingBatch(){ return pendingBatch; }, setPendingBatch(v){ pendingBatch = v; },
  get movingBatch(){ return movingBatch; },
  get alertBatches(){ return alertBatches; }, setAlertBatches(v){ alertBatches = v; },
  openBatchView: (...a) => window.openBatchView(...a), closeBatchView: () => window.closeBatchView(),
  batchViewRows, batchControlsHTML, batchBandHTML, batchDateLabel,
  noteBatchAnswer, updateMovingBadge, WATCH_LEVEL_SHORT_LABEL,
  location,
  get watchPrefs(){ return watchPrefs; },
  setWatchPrefs(w){ watchPrefs = w; },
  watchPrefsDefaults,
  // CAS-1248: prefsWatchMode is the flag wwToggleWin/wwChanged read to decide whether a window switch
  // writes into watchPrefs (the Where & when screen) or onbFlow.watch (the onboarding draft) — exposed
  // through a getter/setter, like watchPrefs above, so a test can drive the real Preferences-mode write
  // path rather than poking watchPrefs by hand.
  get prefsWatchMode(){ return prefsWatchMode; },
  setPrefsWatchMode(v){ prefsWatchMode=!!v; },
  // CAS-1248: watchMoods/watchMoodSel are reassigned wholesale (a delete filters the array, a save pushes
  // a new one) rather than mutated in place, so both are exposed through getters, like watchTab elsewhere
  // in this file, instead of by reference.
  get watchMoods(){ return watchMoods; },
  get watchMoodSel(){ return watchMoodSel; },
  // CAS-1264: applyMoodToState/moodDefaultFieldsNow — plain top-level functions, exported directly so a
  // test can drive the real order:"you" -> filt.sort translation (signed-in vs signed-out) instead of
  // re-deriving it by hand.
  // CAS-1296: moodOrder — derives the pre-CAS-1303 fallback order from topYou/topPublic.
  // CAS-1303: moodSort — the explicit Sort field, falling back to moodOrder's derivation when absent.
  // CAS-1328: moodSource/moodDisplayName — Latest's (id "releases") fixed-by-the-app source and display
  // name, overriding whatever an existing account's stored record carries. filmInLatestWindow/
  // LATEST_WINDOW_DAYS are Latest's own 12-month cinema-release pool test.
  // CAS-1331: moodDraftFrom — the mood sheet's own draft-building function, exported so a test can assert
  // what reopening the sheet after a save would actually show (moodDraft itself is a plain let-bound
  // variable, never reachable outside the engine's own scope) without needing to read DOM the stub swallows.
  applyMoodToState, moodDefaultFieldsNow, moodOrder, moodSort, moodSource, moodDisplayName, moodDraftFrom,
  filmInLatestWindow, LATEST_WINDOW_DAYS,
  // CAS-1287: MOOD_DEFAULTS (the five built-in moods, including the three catalogue starters),
  // moodTopYouN/moodTopPublicN/moodTopYouAvailable/moodTopYouEffectiveN ("Show top"'s own cap-resolution
  // and You-availability pure functions), and moodShowTopKeep (the selection cut itself) — exported so a
  // test can assert the starter shapes, the legacy-best/legacy-top math, and the union/threshold selection
  // directly against small fixture rows, rather than only through watchVisibleRows()'s combined pipeline.
  MOOD_DEFAULTS, moodTopYouN, moodTopPublicN, moodTopYouAvailable, moodTopYouEffectiveN, moodShowTopKeep,
  // CAS-602: the bell's own moment-copy lookup, so a test can assert a monitor moment key can never
  // render as its raw string (see REAL_MOMENT_SAID's own use at the ntfrow render site).
  REAL_MOMENT_SAID,
  // CAS-674: the Agents row's own metrics compute, so a test can check its "total" agrees with the
  // listing (listedCount) rather than the wider watch-ahead set (watchesFilm) it used to read.
  agentMetricsCompute,
  // CAS-681: the account-persistence seam (load/sync/reconcile for cascades/films/lists/watchlists/etc,
  // CAS-212's pendingMerge, CAS-408's reconcile family) lives on window.CascadePersistence, assigned once
  // at the bottom of the account-sync IIFE — a live reference, so a test can stub CascadeAuth.client with
  // a fake Supabase and call e.g. CascadePersistence.loadWatchlistAccount() directly.
  get CascadePersistence(){ return window.CascadePersistence; },
  // CAS-1094: the server-first account store core (acctLoad/acctOp and the persisted op queue) lives on
  // window.CascadeAccountStore, assigned once at the bottom of its own IIFE — the same live-reference
  // reasoning as CascadePersistence above, so a test can stub CascadeAuth.client with a fake Supabase and
  // call acctOp/acctLoad directly.
  get CascadeAccountStore(){ return window.CascadeAccountStore; },
  // CAS-1108: BUILD_INFO is a plain object, exposed by reference (mutated, never reassigned) like cascades
  // elsewhere in this file — a test sets BUILD_INFO.build directly to simulate a client on a given build.
  // buildGateBlocked/buildGateUpdateUrl are reassigned wholesale by checkBuildGate (CascadePersistence,
  // exposed above), so both are exposed through getters, like catalogueHash below.
  BUILD_INFO,
  get buildGateBlocked(){ return buildGateBlocked; },
  get buildGateUpdateUrl(){ return buildGateUpdateUrl; },
  // CAS-843: momentsOf (alert_moments derivation, now off the account's own Where & when Notify switches
  // rather than a per-agent field) lives on window.CascadeShape, the same live-reference reasoning as
  // CascadePersistence above.
  get CascadeShape(){ return window.CascadeShape; },
  // CAS-715: filmIsNew is the Watch On chip's combined "isnew" rule (isNewFound AND admitDrift — "the world
  // moved, not the agent"); admitDrift is exposed by reference (mutated via property assignment inside
  // recomputeFound, never reassigned) so a test can seed/read it the same way firstFound above is. filt/
  // passes/RELAXERS are the Find screen's own filter registry — the "New" filter this ticket adds rides the
  // same seam the existing "recent" filter does, so a test can assert it's registered there directly.
  filmIsNew, admitDrift, trackAdmitDrift, filt, passes, RELAXERS, filtSnapshot, filtRestore,
  // CAS-764: the stub navigator, by reference — so a test can flip .onLine the same way a real device
  // going offline would, and assert the acct banner (which reads navigator.onLine directly) responds.
  navigator,
  // CAS-768: dedupeCascades/cascDedupeSigOf are plain top-level functions, exported directly like cascSigOf
  // above.
  dedupeCascades, cascDedupeSigOf,
  // CAS-782: deleteAgentAsk is the one real delete path (confirm() dialog stubbed above to always proceed),
  // so a test can drive an actual agent deletion — including the release of any pinnedTo/notIn it held —
  // rather than re-deriving the removal by hand. pinFilmToCascadeAndRepaint is window-assigned wire code
  // (wrapped the same way toggleFilmOpt above is) so a test can drive a real hand-placement the same way a
  // person tapping a Watch panel row does.
  deleteAgentAsk, pinFilmToCascadeAndRepaint: (id, cid) => window.pinFilmToCascadeAndRepaint(id, cid),
  // CAS-787: the on-device diagnostics panel's own pure report builders (diagReport/diagReportText) and the
  // per-target status-label helper (diagSyncStatusText) — plain top-level functions, exported directly so a
  // test can assert the panel/copy-button text without a real DOM or the 5-tap gesture.
  diagReport, diagReportText, diagSyncStatusText,
  // CAS-789: rounding out the agent-behaviour suite's export surface — windowEnabled (the watchPrefs
  // Where-and-when gate), msnTrackAreaHTML/msnValueLine (the Cascade score track's own render helpers)
  // and notifyChipHTML (the Watch On chip's own render, alongside agentChipHTML above) — plain top-level
  // functions, exported directly like the rest of this file.
  windowEnabled, msnTrackAreaHTML, msnValueLine, notifyChipHTML,
  // CAS-1128: windowFollowed (now a plain "enabled AND ON" predicate, the CAS-917 start-window-forward
  // model retired) and msnPillsHTML (the independent per-window "Track in" pill row that replaces the
  // retired start/follow chip row, msnChipsHTML) — exported so a test can assert both the placement
  // decision and its render surfaces directly.
  windowFollowed, msnPillsHTML,
  // CAS-1128: msnOnWindows is the shared "which windows is this agent actually tracking" decision
  // msnValueLine/msnPillsHTML/msnTrackAreaHTML all read — exported so a test can assert it directly.
  // toggleAgentWindow is the pill-tap mutator, alongside setAgentScore (the drag mutator) above. msnLastScore
  // (a single remembered value) is reassigned by both, so it's exposed through a getter/setter like
  // flowKind/watchTab elsewhere in this file.
  msnOnWindows, toggleAgentWindow,
  get msnLastScore(){ return msnLastScore; },
  setMsnLastScore(v){ msnLastScore=v; },
  // CAS-790/791: found — the live membership Set recomputeFound rebuilds every pass, by reference like
  // watched/blocked above — needed for the A-F and G/I checks' direct membership assertions.
  // (watchRows/applyWatchRows already reach a test through CascadePersistence, same as the rest of the
  // account-sync IIFE's surface.)
  found,
  // CAS-929: inviteUrlFor/shareTextFor are the pure text/link builders the WhatsApp/SMS device hand-off and
  // its clipboard fallback both read; openNextInviteChannel/openNextRecommendChannel are the hand-off
  // functions themselves (window.open is stubbed to always return null here, so calling them always
  // exercises the clipboard-fallback branch) — exported so a test can assert the fallback's payload really
  // carries the link, the same guarantee CAS-929 asked for on the now-removed navigator.share path.
  inviteUrlFor, shareTextFor, openNextInviteChannel, openNextRecommendChannel,
  // CAS-1175: inviteMessageFor is the pure WhatsApp/SMS text builder openNextInviteChannel now calls, and
  // fmtInviteDate is the one date formatter it shares with the Invite sheet's own calendar field — both
  // exported directly, like inviteUrlFor above, so a test can assert each independently.
  inviteMessageFor, fmtInviteDate,
  // CAS-1121: fpInviteAskHTML is the invite-landing ask panel's own pure render (the Suggested
  // date/note lines, optional) — a plain top-level function, exported directly like inviteUrlFor
  // above, so a test can assert the markup without a real DOM insert.
  fpInviteAskHTML,
  // CAS-1121: sendFilmInvite/openFilmInvite are window-assigned wire code (same wrap shape as
  // sendRecommend/toggleFriendSelect above) — exported so a test can drive a real Invite send (with its
  // name/date/note fields) through the actual function. inviteFriendSel is reassigned wholesale by
  // openFilmInvite/sendFilmInvite, so it's exposed through a getter/setter like recommendFriendSel above.
  // inviteNameVal/inviteDateVal/inviteNoteVal are the sheet's own per-open edit state (same shape as
  // recommendMsgText) — exposed through getter/setters so a test can drive an edit without a real DOM
  // oninput. displayName/loadUserPrefs let a test seed and read the account's own remembered name the
  // same way the real sign-in load path does.
  sendFilmInvite: (...args) => window.sendFilmInvite(...args),
  openFilmInvite: (...args) => window.openFilmInvite(...args),
  get inviteFriendSel(){ return inviteFriendSel; },
  setInviteFriendSel(v){ inviteFriendSel = v; },
  get inviteNameVal(){ return inviteNameVal; },
  setInviteNameVal(v){ inviteNameVal = v; },
  get inviteDateVal(){ return inviteDateVal; },
  setInviteDateVal(v){ inviteDateVal = v; },
  get inviteNoteVal(){ return inviteNoteVal; },
  setInviteNoteVal(v){ inviteNoteVal = v; },
  displayName, inviteDefaultName,
  get displayNameCache(){ return displayNameCache; },
  setDisplayNameCache(v){ displayNameCache = v; },
  // CAS-1125: friendRowHTML is the shared recipient-row renderer (now a single tap target, not a separate
  // circle) and recommendMessageFor is the Recommend sheet's own default-message text — both plain
  // top-level functions, exported directly. toggleFriendSelect is window-assigned wire code (wrapped like
  // toggleFilmOpt above). friends/recommendFriendSel are reassigned wholesale elsewhere (loadFriends,
  // openRecommend/sendRecommend), so both are exposed through a getter/setter, like watchPrefs above.
  friendRowHTML, recommendMessageFor,
  toggleFriendSelect: (ctx, id) => window.toggleFriendSelect(ctx, id),
  // CAS-1131: sendRecommend is window-assigned wire code (same reason as toggleFriendSelect above),
  // exported so a test can drive the real de-dupe-by-email filter instead of re-deriving it.
  sendRecommend: (...args) => window.sendRecommend(...args),
  get friends(){ return friends; },
  setFriends(v){ friends = v; },
  get recommendFriendSel(){ return recommendFriendSel; },
  setRecommendFriendSel(v){ recommendFriendSel = v; },
  // CAS-968: the unread-reply badge/pill decision surface. invites is reassigned wholesale by loadInvites
  // (like watchPrefs/notifyPrefs above), so it's exposed through a getter/setter rather than by reference;
  // invitesUnseenCount/invitesBadgeText are the pure count -> display-text decision every badge reads, and
  // inviteRowHTML is the Invites screen's own per-row render, exported so a test can assert the New pill
  // directly off its HTML rather than driving the DOM.
  get invites(){ return invites; },
  setInvites(v){ invites=v; },
  invitesUnseenCount, invitesBadgeText, inviteRowHTML,
  // CAS-969: the rating-prompt predicate and its state helpers — exported so a test can drive the
  // threshold boundaries directly, and (via loadEngine's shared localStorageStore) assert the "asked"
  // flag really does survive a reload rather than only a second call within the same load.
  reviewPromptEligible, REVIEW_PROMPT_MIN_SESSIONS,
  bumpReviewPromptSessionCount, reviewPromptSessionCount,
  reviewPromptAskedVersion, markReviewPromptAsked, maybeRequestReview,
  // CAS-985: the client-side half of error/failure routing into usage_events. window.onerror is a real
  // property assignment (unlike addEventListener, which the stub below discards), so it's callable
  // directly; handleUnhandledRejection is a plain top-level function for the same reason. logSyncFailed/
  // clientErrorPayload/clientRejectionPayload/authFailedPayload are the pure shaping functions AC4 needs
  // to assert directly; usageQueue is exposed live (get, like watchPrefs elsewhere) so a test can read
  // back what actually reached the queue without waiting on a real Supabase flush.
  onerror: (...args) => window.onerror(...args),
  handleUnhandledRejection, logClientHealthEvent, logSyncFailed,
  clientErrorPayload, clientRejectionPayload, authFailedPayload, diagCurrentScreen, redactPII,
  resetClientHealthEventCounts(){ clientHealthEventCounts = {}; },
  get usageQueue(){ return usageQueue; },
  clearUsageQueue(){ usageQueue = []; },
  get diagLog(){ return diagLog; },
  // CAS-1103: pollCatalogue is a plain top-level function, exported directly like recomputeFound above.
  // catalogueHash is reassigned wholesale on every successful swap (never mutated in place), so it's
  // exposed through a getter/setter like watchPrefs/flowKind elsewhere in this file — a test resets it to
  // null to simulate a fresh load, or reads it back to assert a swap actually landed.
  pollCatalogue, applyStagingOverlay, applyOverlayRows,
  get catalogueHash(){ return catalogueHash; },
  setCatalogueHash(v){ catalogueHash = v; },
  // CAS-1194: reRegisterPushIfGranted is window-assigned-adjacent (a plain top-level async
  // function, like upsertPushToken it calls) — exported directly so a test can drive the native
  // boot-time re-registration path against a stubbed Capacitor global rather than only through
  // the full boot sequence the DOM stub absorbs.
  reRegisterPushIfGranted, removeMyPushToken,
  // CAS-1274: agentAdvancedSet is the single "what counts as set in Advanced" rule shared by the Agents
  // card's ADVANCED-tagged rows and Edit Agent's Basic-view "SET IN ADVANCED" section — exported so a test
  // can assert its four cases directly against fixtures, rather than re-deriving them from rendered HTML.
  agentAdvancedSet,
  // CAS-1326: attributionHTML (the card's "which agents would find this" chip) — exported so a test can
  // assert its Watch-mode output directly, rather than only through cardTopHTML's combined render.
  // commitDraft is the Briefing/builder's own save chokepoint, a plain top-level function; draft is the
  // module-level editing buffer commitDraft reads, reassigned wholesale (new/applied templates, discarded
  // edits), so it's exposed through a getter/setter like watchPrefs/flowKind elsewhere in this file.
  // watchNavKey is render()'s own "did anything navigational change" key — exported so a test can assert
  // it directly instead of only through render()'s rebuild-vs-patch choice.
  attributionHTML, commitDraft, watchNavKey,
  get draft(){ return draft; },
  setDraft(d){ draft = d; },
  // CAS-1365: oamMoodBarFor is the v2 mood sheet's own reinstated "mood minimum score" rule (the higher of
  // the agent's own bar and the mood's minScore) — exported so a test can assert it directly against a
  // fixture criteria/mood pair, the same convention oaBar above uses.
  oamMoodBarFor,
  // CAS-1364: oamFilmMeetsMoodRules/filmInOneAgentMood are mood membership's own RULES/full-membership
  // layers (filmInOneAgentMood wraps oamFilmMeetsMoodRules with the hand add/take-out override) — exported
  // so a test can assert the mood's own watched:true|false switch against a fixture film/mood/criteria
  // triple directly, the same convention oamMoodBarFor above uses. oamMoodDefaultFields is the blank mood
  // shape (handOnly/watched/etc.) a fixture mood is built from.
  oamFilmMeetsMoodRules, filmInOneAgentMood, oamMoodDefaultFields,
  svcShort, oamStreamSvcs, oamSvcRule, oamSvcAccepts, oamSvcNarrows, oamFilmPassesMoodSvc, oamMoodSkipsMyServices, oamSvcSummary, oamSvcFieldsFromDraft,   // CAS-2388
  oamMoodRated, OAM_RATED_KEYS,   // CAS-2293
  // CAS-1366: oamFilmMeetsReleasesRules is Releases' own RULES layer, alongside oamFilmMeetsMoodRules above
  // (filmInOneAgentMood dispatches to one or the other by mood.id). ONE_AGENT_MOOD_BUILTINS is the builtin
  // mood list a never-saved v2 account's defaults are built from (oamMoodDefaultsNow); oamMoodDraftFrom is
  // the v2 mood sheet's own draft-building function, the same convention moodDraftFrom (v1) is exported for
  // above. oamMoodsListReal is the account's own real v2 mood list (falling back to the builtins in memory).
  oamFilmMeetsReleasesRules, oamFilmInReleasesWindow, oneAgentStarterMoods, ONE_AGENT_MOOD_BUILTINS, oamMoodDraftFrom, oamMoodsListReal,
  // CAS-1395: oamMoodFromDraft is the mood-shape builder Save and the "will show N of T" count share;
  // MOOD_MAX is the mood-row cap the visibility helper below also gates on; oamSvcChipLabel is the mood
  // sheet's/Find's own short service-chip label (the prefill's own name fallback reads it too) — exported
  // directly so a test can assert each against a fixture rather than re-deriving them.
  // CAS-1690: a list's genre state (Off / Include / Favourite), its favourites reader, the draft's tick reader and
  // the onboarding grid renderer the list sheet reuses — exported so list-favourites.test.mjs can assert them.
  oamMoodGenreState, oamMoodFavs, oamDraftTicked, OAM_INCLUDE_PCT, OAM_FAV_BOOST, oafFavGridCellsHTML,
  get oamDraft(){ return oamDraft; },
  oamMoodFromDraft, MOOD_MAX, oamSvcChipLabel,
  // CAS-1400: the genre|keyword mode resolver.
  oamMoodMode, oamKeywordOn,
  // CAS-1395: Find's "Save as mood" — oamFindPrefillFields (the pre-filled draft's people/svc/name/watched),
  // oamFromFindCount (the sheet's own live count against a film list) and findSaveAsMoodVisible (the
  // button's own show/hide rule) — exported so a test can assert each directly against a fixture, the same
  // convention oamFilmMeetsMoodRules above uses.
  oamFindPrefillFields, oamFromFindCount, findSaveAsMoodVisible,
  // CAS-1370: oamFilmAge is the canonical age_rating a mood's ages gate actually compares against (null
  // for an unrated film, so the gate above knows not to exclude it); oamWilCase is "Where it lists"'s own
  // per-film reasoning — exported so a test can assert its sentence text directly, the same convention
  // oamFilmMeetsMoodRules above uses.
  oamFilmAge, oamWilCase, oamWilMoodGateReason,
  // CAS-1374: OAM_SHOW_OPTS/oamApplyShowCap are the mood sheet's Show row and its own cut — exported so a
  // test can assert the All/Best 20/40/60/80 tiers and the cut's cardinality directly, the same convention
  // OAM_WIL_STATUS_LABEL-adjacent exports above use. watchSearch is already exported above (CAS-718) but
  // reused here for the "anything else" Find reason.
  OAM_SHOW_OPTS, oamApplyShowCap,
  // CAS-1369: oaFav is the ♥ favourite read (c.styles[style].fav); oamOrderScore is the ordering lift on
  // top of oneScoreFor (ordering/the Best-N cut only, never membership/the score box); OAM_FAV_LIFT is the
  // lift's own +5 — exported so a test can assert each directly, the same convention oaBar/oneScore above
  // use. oamWilRankInMood is "Where it lists"'s own per-film rank within a mood's Best-N cut, exported so a
  // test can assert it stays honest to oamApplyShowCap's watched-doesn't-count rule.
  oaFav, oamOrderScore, oamWilRankInMood,
  // CAS-1411: the cross-mood check and the shared Watched-selection helper it now swaps in.
  oamFilmShownInMood, moodWatchedSel, oamWilStageKeyFor, REVIEW_STEPS,
  // CAS-1379: filmMatchesSearch is the shared title/director/cast matcher Find's findSortedRows and the
  // listing's own filt.search test both call — exported directly so a test can assert the matching rule
  // itself against the real catalogue, rather than only through either call site's combined output.
  filmMatchesSearch,
  // CAS-2347: TV shows — SHOWS is reassigned wholesale by loadShows/applyShowsFlag, so a getter; the rest are the
  // pure seams the Database search, the show card and the Progress states are asserted through.
  get SHOWS(){ return SHOWS; }, set SHOWS(v){ SHOWS = v; _showsById = null; }, get SHOWS_ENABLED(){ return SHOWS_ENABLED; },
  T, renderAbout, HELP_ARTICLES, TOURS, TOUR_STEPS, TUTORIAL_ROWS, TUT_BANNERS, oafWhoHTML, oafWelcomeHTML, setShowsEnabledDirect(v){ SHOWS_ENABLED = v; },   // CAS-2344
  titleById, applyShowsFlag, loadShows, findShowsOn, findSortedRows, findTypeHTML, findCountText, showCardHTML, showBadgeList, expandedSet,
  showSeasonChip, SHOW_PROGRESS_STATES, showProgress, showRatings, showProgressLabel,
  // CAS-2340: list type (Movies | Shows), Shows-list matching, Releases · Shows, the Shows-only filters.
  moodMedium, moodHasShows, moodHasMovies, interleaveTypes, OAM_SHOW_N, filmInOneAgentMood, showInOneAgentMood, showsListRows, showsListStatusCounts, releasesShowsMood, RELEASES_SHOWS_ID,
  renderWatchTop, renderTasteScreen, setWatchStageDirect(k){ window.setWatchStage(k); },   // CAS-2341, CAS-2357
  oamToggleShowInMood, watchStageStopsNow, renderOamMoodSheetBody, oamGenresFor, setOamDraftMedium: window.setOamDraftMedium,
  set oamDraft(v){ oamDraft = v; }, openOamMoodSheetForNew: window.openOamMoodSheetForNew, setWatchMoodSelDirect(v){ watchMoodSel = v; }, setWatchTabDirect(v){ watchTab = v; },
  get findType(){ return findType; }, setFindTypeDirect(t){ findType = t; },
  // CAS-2343: Alerts as one feed with All / Movies / Shows chips and a SHOW tag per card.
  movingCardHTML, movingTypeCounts, movingTypeFilter, movingTypeChipsHTML, movingStatusOf, REAL_MOMENT_SAID, setMovingTypeDirect(t){ movingType = t; },
  setFindSearchDirect(raw){ findSearchRaw = raw; findSearch = raw.trim().toLowerCase(); },
  // CAS-1382: collectionFilmsSorted is the Series row's own release-order member list (shared with Find's
  // collection-mode findSortedRows branch) — exported so a test can assert the sort directly. findCollectionFilter
  // is reassigned wholesale by openFindCollection/clearFindCollectionFilter (both window-assigned wire code,
  // wrapped the same way toggleFilmOpt elsewhere in this file is), so it's exposed through a getter, like
  // watchTab elsewhere in this file.
  collectionFilmsSorted,
  get findCollectionFilter(){ return findCollectionFilter; },
  openFindCollection: (id) => window.openFindCollection(id),
  clearFindCollectionFilter: () => window.clearFindCollectionFilter(),
  // CAS-1399: the prefs-only poll's own visible/hidden gate reads document.visibilityState directly —
  // exposed read/write, same shape as every other test seam here (e.g. SAVING_INDICATOR_DELAY_MS in
  // app_template.html's own CascadePersistence export), so a test can flip it without a real tab switch.
  get documentVisibilityState(){ return document.visibilityState; },
  setDocumentVisibilityState(v){ document.visibilityState = v; },
  // CAS-1399: the real #watchSheet open/close chokepoints, wrapped the same way toggleFilmOpt/
  // toggleWatchAgent elsewhere in this file are, so a test can drive the poll's "skip while the mood sheet
  // is open" guard through the actual window.watchSheetOpen flag rather than a copy of it.
  openWatchSheet: () => window.openWatchSheet(),
  closeWatchSheet: () => window.closeWatchSheet(),
};
`;

/** Read index.html, take its ONE classic engine script, and evaluate it against the stub DOM. */
export function loadEngine({ htmlPath = path.join(ROOT, "index.html"), localStorageStore } = {}){
  const html = fs.readFileSync(htmlPath, "utf8");
  // CAS-2018: the engine is the inert #appMain block now (the catalogueBoot loader injects it once the catalogue
  // has arrived); there is no inline catalogue any more, so the harness plays the loader's part below.
  const TAG = '<script type="text/plain" id="appMain">';
  const open = html.indexOf(TAG);
  if(open < 0) throw new Error(`no #appMain engine <script> found in ${htmlPath}`);
  const close = html.indexOf("</script>", open);
  if(close < 0) throw new Error(`unterminated <script> in ${htmlPath}`);
  const src = html.slice(open + TAG.length, close);
  // A truncated or reshaped build would silently give us a tiny "engine" that passes everything, so refuse
  // anything that obviously isn't it.
  if(src.length < 200000) throw new Error(`engine script is only ${src.length} chars — is this a real build?`);

  const ctx = makeContext(localStorageStore);
  // CAS-2018: what index.html used to inline — movies.json's own records — handed over as window.__CATALOGUE__,
  // so MOVIES is the same filled array, synchronously, that every test has always seen.
  ctx.__CATALOGUE__ = JSON.parse(fs.readFileSync(path.join(ROOT, "movies.json"), "utf8")).movies;
  // CAS-2182: tests/js/fixed-clock.mjs may have replaced the host Date; the engine's own realm must share it, or
  // the test file and the engine would disagree about what "now" is.
  if(globalThis.Date.name === "ShiftedDate") ctx.Date = globalThis.Date;
  const sandbox = vm.createContext(ctx);
  vm.runInContext(src + EXPORTS, sandbox, { filename: `${path.basename(htmlPath)}#engine`, timeout: 120000 });
  const api = ctx.__ENGINE__;
  if(!api) throw new Error("engine loaded but exported nothing");
  for(const [k, v] of Object.entries(api)) if(v === undefined) throw new Error(`engine export "${k}" is undefined`);
  // CAS-2104: Taste ignores genres that no OWN list uses (Cinema releases is a feed, never one of "your lists"), so
  // a fixture account needs one list. Default: "Me", every genre Include, no Favourites. A test that wants other
  // lists replaces api.watchMoods's contents.
  api.watchMoods.push(...api.oamMoodsListReal(), { v2:true, id:"me", name:"Me", handOnly:false, watched:false, cinemaOnly:false,
    styles:[...api.ALL_GENRES], favs:[], topShare:null, ages:[], awards:"any", years:0, show:"all", sort:"score", in:[], out:[], svc:null, people:"" });
  return api;
}

/** A fresh flow, seeded exactly the way a person walking the app seeds it. */
export function pickInLane(E, kind, presetKey){
  // CAS-1344: flowStart() with no key opens the one-agent first run now, which never seeds the old flow's state;
  // an explicit key ("v2_about" here, as the old first run opened on) still does, and that is all this helper needs.
  E.flowStart("v2_about");
  E.setFlowKind(kind);
  E.pickStarter(presetKey);
  return E;
}

/**
 * CAS-2223: the one way a test may clone a live catalogue film. A bare `{ ...donor, tmdb_id, status }` inherits
 * whatever the daily refresh last wrote to the donor, and the 16 Dec refresh showed how that bites: the first
 * unwatched film (Avengers: Doomsday) opened in cinemas, its availability_confidence went from "confirmed" to
 * "estimated", and a clone marked "upcoming" with no cinema date was then correctly not listed. So every field
 * that affects listing is set explicitly here — availability_confidence, window_dates, release_dates,
 * cinema_release, cinema_date and offers — and only what the caller passes in `overrides` differs. The donor
 * still supplies the incidental fields (title, genres, language, scores) other predicates read.
 * tests/js/cas2223-clone-helper.test.mjs fails any test file that spreads a donor without going through this.
 */
export function cloneCatalogueFilm(donor, overrides = {}){
  return {
    ...donor,
    availability_confidence: "confirmed",
    window_dates: null,
    release_dates: [],
    cinema_release: false,
    cinema_date: null,
    offers: [{ service: "Test", type: "sub", price: null, format: null }],
    ...overrides,
  };
}
