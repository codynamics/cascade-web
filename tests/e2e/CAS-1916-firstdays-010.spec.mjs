// CAS-1916 / FIRSTDAYS-010: a push or email link opens its own "From your email" view in Alerts.
//   - the view has the band and an All alerts button (CAS-2011: no To decide row on the Alerts screen)
//   - an emailed film stays in its view, tagged Watched, after it is watched
// Guest-mode and network-free: the one server read (window.loadAlertBatch) and write (window.writeAlertAnswer) are
// stubbed, the device is made to look signed in, and everything else is the shipped app. The only way into the view is
// the same call a link/push makes (openBatchView); All alerts is a real tap.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const BATCH = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

test("FIRSTDAYS-010: an email link opens the From your email view; Watched stays tagged, and the Alerts screen never shows a To decide row", async ({ page }) => {
  await guestOnboarded(page);
  const films = await page.evaluate(({ batch }) => {
    const cp = window.CascadePersistence;
    cp.accountActive = () => true;
    cp.agentFilmsReady = true;
    localStorage.setItem("cascade_had_account", "1");
    movingReady = true;
    const two = MOVIES.filter(m => !watched.has(m.tmdb_id) && !blocked.has(m.tmdb_id)).slice(0, 2).map(m => m.tmdb_id);
    window.writeAlertAnswer = () => {};
    window.loadAlertBatch = async id => id === batch ? {
      batch: { id: batch, sydney_date: sydneyYMD(Date.now()), kind: "daily", headline: "Two films for you" },
      rows: two.map((mid, i) => ({ id: `n${i}`, movie_id: mid, moment: i === 0 ? "catchup" : "hits_rent",
        title: "x", cascade_name: "x", found_at: new Date().toISOString(), read_at: null, answer: null, answered_at: null, batch_id: batch })),
    } : null;
    alertBatches = [{ id: batch, sydney_date: sydneyYMD(Date.now()), headline: "Two films for you",
      films: two.map(mid => ({ movie_id: mid, answer: null })) }];
    return two;
  }, { batch: BATCH });
  expect(films.length).toBe(2);

  // Normal Alerts view: both films are undecided, and there is no To decide row (CAS-2011).
  await page.evaluate(() => { openMovingScreen(); });
  await expect(page.locator("#movingScreen")).toHaveClass(/open/);
  await expect(page.locator("#movingScreen .mvdecide")).toHaveCount(0);

  // The link/push call opens the email's own view: band + All alerts + exactly this batch's films.
  await page.evaluate(async b => { await openBatchView(b, null); }, BATCH);
  await expect(page.locator("#movingBand")).toContainText("From your email");
  await expect(page.locator("#movingBand .mvbandbtn")).toHaveText("All alerts");
  for (const id of films) await expect(page.locator(`#movingScreen [id="card-${id}"]`)).toHaveCount(1);

  // Watching a film does not remove it: it stays in the view, tagged Watched.
  await page.evaluate(id => { setOpinion(id, "enjoyed"); }, films[0]);
  await page.evaluate(async b => { await openBatchView(b, null); }, BATCH);
  await expect(page.locator(`#movingScreen [id="card-${films[0]}"]`)).toHaveCount(1);
  await expect(page.locator("#movingScreen .mvchip.watched")).toHaveCount(1);

  // All alerts returns to the normal view (band gone); one film is still undecided, and still no To decide row.
  await page.locator("#movingBand .mvbandbtn").click();
  await expect(page.locator("#movingBand")).toHaveCount(0);
  await expect(page.locator("#movingScreen .mvdecide")).toHaveCount(0);

  // Answer the last film: still none.
  await page.evaluate(id => { setOpinion(id, "enjoyed"); renderMovingScreen(true); }, films[1]);
  await expect(page.locator("#movingScreen .mvdecide")).toHaveCount(0);
});
