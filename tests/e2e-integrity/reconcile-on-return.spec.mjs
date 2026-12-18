// CAS-1219: reconcileOnReturn() used to re-pull only cascades, user_prefs and the alert ledger — verdicts
// (user_films), Watch On and pins (film_watch/film_picks), notify prefs, the admission ledger (agent_films),
// invites and friends were never re-read after boot, so a device left open across a change made on another
// device could show a different account for a whole session (the 7 Oct iPhone-vs-PC report this ticket
// opens with). Drives the real app against the local Supabase stack, same convention as
// account-integrity.spec.mjs/server-first.spec.mjs.
import { test, expect } from "@playwright/test";
import {
  admin, createTestUser, seedCascades, seedUserPrefs, seedNotifyPrefs, testEmail, testRefCode,
  recordRestRequests, restWrites, gotoIntegrityFresh, signInFromSplash, isLandingSnapshotWrite, isAdjHistWrite, viewPatchKeys,
} from "./helpers.mjs";
import { settleListing } from "../e2e/helpers.mjs";

async function waitForAccountLoads(page){
  await page.waitForFunction(() => {
    const cp = window.CascadePersistence;
    return cp && cp.userPrefsReady && cp.notifyPrefsReady && cp.filmWatchReady && cp.agentFilmsReady;
  }, { timeout: 30_000 });
}

test("AC1: a verdict, Watch On, a pin, the email switch, a moving_seen change and a friend add on A all arrive on B via reconcileOnReturn(), which sends zero non-GET requests", async ({ browser }) => {
  const email = testEmail("cas1219-ac1");
  const user = await createTestUser(email);
  const [agent] = await seedCascades(user.id, [{ name: "AC1 agent" }]);
  await seedUserPrefs(user.id, {
    moving_seen: { seed1: "new", seed2: "changed" },
  });
  await seedNotifyPrefs(user.id, { in_app: true, email_on: false, email_address: email });

  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  try{
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await gotoIntegrityFresh(pageA);
    await signInFromSplash(pageA, email);
    await settleListing(pageA);
    await waitForAccountLoads(pageA);

    await gotoIntegrityFresh(pageB);
    await signInFromSplash(pageB, email);
    await settleListing(pageB);
    await waitForAccountLoads(pageB);

    const filmId = await pageA.evaluate(() => MOVIES[0].tmdb_id);
    const pinFilmId = await pageA.evaluate(() => MOVIES[1].tmdb_id);

    // 1. a film marked Watched
    await pageA.evaluate((id) => window.setOpinion(id, "liked"), filmId);
    await expect.poll(async () => {
      const { data } = await admin.from("user_films").select("status")
        .eq("user_id", user.id).eq("movie_id", String(filmId)).maybeSingle();
      return data && data.status;
    }, { timeout: 15_000 }).toBe("liked");

    // 2. a manual Watch On choice
    await pageA.evaluate((id) => {
      const e = entryFor(id);
      e.wins = e.wins || {}; e.winsSource = e.winsSource || {};
      e.wins.stream = true; e.winsSource.stream = "manual";
      saveNotify();
      window.CascadePersistence.pushFilmWatch(id);
    }, filmId);
    await expect.poll(async () => {
      const { data } = await admin.from("film_watch").select("windows")
        .eq("user_id", user.id).eq("movie_id", String(filmId)).maybeSingle();
      return data && data.windows;
    }, { timeout: 15_000 }).toEqual(["stream"]);

    // 3. a pin
    await pageA.evaluate(([id, cid]) => {
      const e = entryFor(id);
      e.pinnedTo = [cid];
      window.CascadePersistence.pushFilmPick(id);
    }, [pinFilmId, agent.id]);
    await expect.poll(async () => {
      const { data } = await admin.from("film_picks").select("pinned_to")
        .eq("user_id", user.id).eq("movie_id", String(pinFilmId)).maybeSingle();
      return data && data.pinned_to;
    }, { timeout: 15_000 }).toEqual([agent.id]);

    // 4. the email alerts switch
    await pageA.evaluate(() => { notifyPrefs.emailOn = true; saveNotifyPrefs(); });
    await expect.poll(async () => {
      const { data } = await admin.from("notify_prefs").select("email_on").eq("user_id", user.id).maybeSingle();
      return data && data.email_on;
    }, { timeout: 15_000 }).toBe(true);

    // 5. a moving_seen entry changed and another dropped (CAS-1402: the user_prefs jsonb round-trip example
    // that used to be the removed register column)
    await pageA.evaluate(() => { movingSeen.seed1 = "changed"; delete movingSeen.seed2; saveMovingSeen(); });
    await expect.poll(async () => {
      const { data } = await admin.from("user_prefs").select("moving_seen").eq("user_id", user.id).maybeSingle();
      const ms = (data && data.moving_seen) || {};
      return [ms.seed1, "seed2" in ms];
    }, { timeout: 15_000 }).toEqual(["changed", false]);

    // 6. a friend added
    const { error: friendErr } = await admin.from("friends")
      .insert({ owner_id: user.id, name: "New Friend", email: "cas1219-friend@integrity.test" });
    if(friendErr) throw new Error(`seeding friend failed: ${friendErr.message}`);

    // B, already open and idle, reconciles once — every change above must arrive, and B must send
    // nothing but GETs to do it.
    const requestsB = recordRestRequests(pageB);
    // CAS-2285: force B's landing snapshot save (CAS-2020, 500 ms debounce) to land while B reconciles, so every run
    // meets the slow-runner case instead of only some. Forgetting what was last sent makes the next save go out.
    await pageB.evaluate(() => {
      landingSnapSent = null; landingSnapAt = 0;
      landingSnapshotSave([true]);
      return window.CascadePersistence.reconcileOnReturn();
    });

    await expect.poll(() => pageB.evaluate((id) => opinionOf(id), filmId), { timeout: 15_000 }).toBe("liked");
    await expect.poll(() => pageB.evaluate((id) => {
      const e = notify[id];
      return e && e.wins ? Object.keys(e.wins).filter(k => e.wins[k]).sort() : [];
    }, filmId), { timeout: 15_000 }).toEqual(["stream"]);
    await expect.poll(() => pageB.evaluate((id) => (notify[id] && notify[id].pinnedTo) || [], pinFilmId),
      { timeout: 15_000 }).toEqual([agent.id]);
    await expect.poll(() => pageB.evaluate(() => notifyPrefs.emailOn), { timeout: 15_000 }).toBe(true);
    await expect.poll(() => pageB.evaluate(() => [movingSeen.seed1, "seed2" in movingSeen]),
      { timeout: 15_000 }).toEqual(["changed", false]);
    await expect.poll(() => pageB.evaluate(() => friends.some(f => f.name === "New Friend")),
      { timeout: 15_000 }).toBe(true);

    // CAS-2285: the only write allowed is CAS-2020's landing snapshot - a merge_user_prefs_view request whose patch
    // holds landing_snapshot and nothing else. The bodies are printed so a failure shows what B really sent.
    const writesB = restWrites(requestsB);
    expect(writesB.filter(r => !isLandingSnapshotWrite(r) && !isAdjHistWrite(r)),
      `B's own reconcile must send zero non-GET requests (bar a landing_snapshot-only or adjHist-only patch); sent: ${JSON.stringify(writesB.map(r => ({ table: r.table, keys: viewPatchKeys(r), body: r.body && r.body.slice(0, 300) })))}`)
      .toEqual([]);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("AC2: an emptied taste object on the server is adopted by reconcileOnReturn(), not read as unanswered", async ({ page }) => {
  const email = testEmail("cas1219-ac2");
  const user = await createTestUser(email);
  await seedCascades(user.id, [{ name: "AC2 agent" }]);
  await seedUserPrefs(user.id, { ref_code: testRefCode("CAS1219AC2"), taste: { langs: ["fr"] } });

  await gotoIntegrityFresh(page);
  await signInFromSplash(page, email);
  await settleListing(page);
  await waitForAccountLoads(page);

  await expect.poll(() => page.evaluate(() => tasteBase.langs), { timeout: 15_000 }).toEqual(["fr"]);
  const defaultLangs = await page.evaluate(() => baseDefaults().langs);

  const { error } = await admin.from("user_prefs").update({ taste: {} }).eq("user_id", user.id);
  if(error) throw new Error(`clearing taste failed: ${error.message}`);

  await page.evaluate(() => window.CascadePersistence.reconcileOnReturn());

  await expect.poll(() => page.evaluate(() => tasteBase.langs), { timeout: 15_000 }).toEqual(defaultLangs);
});

test("AC3: an unsent user_films write survives reconcileOnReturn() on screen, and sends once the network returns", async ({ page }) => {
  const email = testEmail("cas1219-ac3");
  const user = await createTestUser(email);
  await seedCascades(user.id, [{ name: "AC3 agent" }]);

  await gotoIntegrityFresh(page);
  await signInFromSplash(page, email);
  await settleListing(page);
  await waitForAccountLoads(page);

  const filmId = await page.evaluate(() => MOVIES[0].tmdb_id);
  await page.evaluate(() => { window.CascadeAccountStore.ACCT_OP_RETRY_DELAYS = [50, 50, 50]; });
  await page.route("**/rest/v1/user_films*", route => route.abort());

  await page.evaluate((id) => window.setOpinion(id, "liked"), filmId);
  await expect.poll(
    () => page.evaluate(() => window.CascadeAccountStore.queue.some(op => op.table === "user_films")),
    { timeout: 10_000 },
  ).toBe(true);

  await page.evaluate(() => window.CascadePersistence.reconcileOnReturn());
  await page.waitForTimeout(500);
  expect(await page.evaluate((id) => opinionOf(id), filmId),
    "reconcileOnReturn() must not undo this device's own unsent verdict").toBe("liked");
  expect(await page.evaluate(() => window.CascadeAccountStore.queue.some(op => op.table === "user_films")),
    "the write must still be queued, unsent").toBe(true);

  await page.unroute("**/rest/v1/user_films*");
  await page.evaluate(() => window.CascadePersistence.syncNow());
  await expect.poll(async () => {
    const { data } = await admin.from("user_films").select("status")
      .eq("user_id", user.id).eq("movie_id", String(filmId)).maybeSingle();
    return data && data.status;
  }, { timeout: 15_000 }).toBe("liked");
});

test("AC4/AC5: a delayed boot shows the loading state (never this device's stale cache) until the fan-out settles, writes nothing early, and ends on the server's own agent and score", async ({ page }) => {
  const email = testEmail("cas1219-ac45");
  const user = await createTestUser(email);
  const [agent] = await seedCascades(user.id, [{ name: "AC45 Distinct Agent",
    criteria: { watchMarkers: { stream: 70 }, status: ["included_streaming"], kind: "stream" } }]);
  // CAS-1702: banners show from day one and persist a per-screen shown count to user_prefs.view.tutSeen on
  // first render - a legitimate write, but not what this test is about. Seed Watch's tour as played so no
  // banner (and so no write) happens.
  await seedUserPrefs(user.id, { ref_code: testRefCode("CAS1219AC45"), view: { tutSeen: { watch: { played: true, dismissed: 0, shown: 0 } } } });
  await seedNotifyPrefs(user.id, { in_app: true, email_on: true, email_address: email });

  // A clean boot first, so the account load genuinely ran once before this device "reboots".
  await gotoIntegrityFresh(page);
  await signInFromSplash(page, email);
  await settleListing(page);
  await waitForAccountLoads(page);
  expect(await page.evaluate(() => cascades[0].watchMarkers.stream)).toBe(70);

  // CAS-1804: Nightly QA #5 saw the final "nothing non-GET" check fail on one POST to agent_films (passed on
  // retry). That POST is the app's legitimate first-ever admission write: the first boot's admissions
  // (recomputeFound passes that run after the account loads, as user_prefs/film_watch apply) can still be
  // queued or in flight when waitForAccountLoads returns, so a reload straight after leaves the server one
  // admission short and the reloaded device correctly writes it. Quiesce the first boot before "rebooting":
  // the acct queue is empty and the server's agent_films count has held steady across two reads 1s apart.
  // Only the setup changes; every assertion on the reloaded boot is untouched.
  const agentFilmCount = async () => {
    const { count, error } = await admin.from("agent_films")
      .select("movie_id", { count: "exact", head: true }).eq("user_id", user.id);
    if(error) throw new Error(`counting agent_films failed: ${error.message}`);
    return count;
  };
  await expect.poll(async () => {
    const queued = await page.evaluate(() => window.CascadeAccountStore.queue.length);
    if(queued) return false;
    const a = await agentFilmCount();
    await page.waitForTimeout(1000);
    const b = await agentFilmCount();
    return a === b && !(await page.evaluate(() => window.CascadeAccountStore.queue.length));
  }, { timeout: 30_000, message: "first boot never finished persisting its admissions" }).toBe(true);

  // CAS-2291: CAS-2111's knows-you score ({d0, now}) is pushed to user_prefs.view.knows on the page's own
  // hidden moment, and a reload fires that on the first boot's document - so a first-ever `knows` write could
  // land after the reloaded document committed. It is the same legitimate first-boot write as the admissions
  // above, only hidden from this test until CAS-2285 judged writes by body. Make the first boot send it now and
  // wait until the server holds it; the reloaded boot then adopts it (knowsAdopt) and has nothing to write.
  // Setup only: the final "nothing non-GET" check is untouched and still allows only the landing snapshot.
  await page.evaluate(() => { knowsYouSync(); knowsPush(); });
  await expect.poll(async () => {
    const { data } = await admin.from("user_prefs").select("view").eq("user_id", user.id).maybeSingle();
    const k = data && data.view && data.view.knows;
    return !!k && typeof k.d0 === "number" && typeof k.now === "number"
      && !(await page.evaluate(() => window.CascadeAccountStore.queue.length));
  }, { timeout: 15_000, message: "first boot never persisted its knows-you score" }).toBe(true);

  // CAS-1221: there is no on-device mirror left to doctor (cascade_cascades is never written) — a reload
  // starts this device's own `cascades` at [] unconditionally, which is the thing AC4/AC5 actually need to
  // prove: NOTHING, stale or otherwise, may paint before the fan-out settles.

  // AC5: every /rest/v1/ response is held at boot until the test releases it. CAS-1778: this was a fixed 3s
  // timer, raced by `waitForFunction` + a 1200ms sleep - on a slow runner those could outlast the 3s, the
  // fan-out settled, groups rendered and the "still loading" assertions failed intermittently. Holding the
  // requests behind an explicit gate makes "mid-load" a state the test controls, not a wall-clock window.
  let releaseRest;
  const restGate = new Promise(r => { releaseRest = r; });
  await page.route("**/rest/v1/**", async route => {
    await restGate;
    await route.continue();
  });
  const allRequests = recordRestRequests(page);
  // CAS-1586: a keepalive/unload flush from the FIRST (already-settled) boot can start after reload() is
  // called but before the new document commits, and would be counted against the reloaded page. Only
  // requests that started at or after the reloaded document committed belong to this boot.
  let committedAt = Infinity;
  page.on("framenavigated", f => { if(f === page.mainFrame() && committedAt === Infinity) committedAt = Date.now(); });
  const requests = { filter: fn => allRequests.filter(r => r.startedAt >= committedAt).filter(fn) };
  await page.reload();
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));

  // The fan-out is held: no group (so no film count), the loading state instead. Wait for the app's own
  // loading-state signal rather than a timer, then give any early (wrong) render a moment to show itself.
  await page.waitForSelector("#groups .acctloading");
  await page.waitForTimeout(500);
  const duringLoad = await page.evaluate(() => ({
    groups: document.querySelectorAll("#groups .group").length,
    loading: !!document.querySelector("#groups .acctloading"),
  }));
  expect(duringLoad.groups, "no group — and so no film count — may render before the fan-out settles").toBe(0);
  expect(duringLoad.loading, "the loading state must be showing instead").toBe(true);
  expect(restWrites(requests), "no non-GET request may start before the fan-out has settled").toEqual([]);

  releaseRest();
  await settleListing(page);
  await waitForAccountLoads(page);

  const after = await page.evaluate(() => ({ name: cascades[0].name, stream: cascades[0].watchMarkers.stream }));
  expect(after.name).toBe("AC45 Distinct Agent");
  expect(after.stream).toBe(70);

  const live = await admin.from("cascades").select("criteria").eq("id", agent.id).single();
  expect(live.data.criteria.watchMarkers.stream, "the server row must be unchanged by the doctored local cache")
    .toBe(70);
  // CAS-2097: CAS-2020's landing snapshot is a legitimate write AFTER the fan-out settles - the first rebuild of the
  // landing list saves {list, stage counts, top 5 cards} to view.landing_snapshot through merge_user_prefs_view
  // (debounced, so it lands inside this window only sometimes: Nightly QA saw it as a flaky POST). Allow exactly that
  // one rpc here; any other write, and every write before the fan-out settled (asserted above), still fails.
  // CAS-2285: "exactly that" is now judged by the body, not the name: the patch must hold landing_snapshot only.
  expect(restWrites(requests).filter(r => !isLandingSnapshotWrite(r)),
    "still nothing non-GET once the fan-out has fully settled (bar the CAS-2020 landing snapshot)").toEqual([]);
});
