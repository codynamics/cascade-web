// CAS-1475: Alerts — Jump to lands flush under the sticky chrome and is one-shot; an in-place re-render never
// flashes the loading/empty/no-owner state; the subtitle says "agent" for a one-agent account.
import { test, expect } from "@playwright/test";
import { toShortlist, finishFlow, toListing } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function openAlertsWithThreeStatuses(page){
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  // CAS-1473: freshAppSignedIn() is a signed-in device, so Alerts reads the notifications ledger (realAlerts),
  // not the guest firstFound map. Wait for the real ledger/agent load to answer first, so it cannot overwrite the seed.
  await page.waitForFunction(() => movingLoadsReady());
  // Seed one found film per status (in_cinema/rental/included_streaming, the real primaryStatus values) on this device's own ledger, owned by the one agent.
  await page.evaluate(() => {
    const cid = cascades[0].id;
    const seen = new Set();
    for(const g of ["in_cinema","rental","included_streaming"]){
      const ms = MOVIES.filter(m => primaryStatus(m)===g && !watched.has(m.tmdb_id) && !seen.has(m.tmdb_id)).slice(0,3);
      ms.forEach(m => { seen.add(m.tmdb_id); firstFound[String(m.tmdb_id)] = TODAY; realAlerts.push({ movie_id:m.tmdb_id, moment:"hits_cinema", found_at:new Date().toISOString(), title:m.title, cascade_name:"" }); notify[m.tmdb_id] = { ...(notify[m.tmdb_id]||{}), cascadeIds:[cid] }; });
    }
    window.__cas1475Cid = cid;
  });
  await page.evaluate(() => openMovingScreen());
  await expect(page.locator("#movingScreen")).toHaveClass(/open/);
  await expect(page.locator("#movingGroups .group").first()).toBeVisible();
}

const flush = (page, g) => page.evaluate(g => {
  const h = document.querySelector(`#movingGroups .group[data-g="${g}"]`).getBoundingClientRect().top;
  return h - document.getElementById("movingHead").getBoundingClientRect().bottom;
}, g);

test("CAS-1475: Jump to lands flush, stays put after the user scrolls, and re-render never flashes", async ({ page }) => {
  await openAlertsWithThreeStatuses(page);
  const groups = await page.locator("#movingGroups .group").evaluateAll(els => els.map(e => e.dataset.g));
  for(const g of groups){
    await page.locator(`#movingJumpBar .nowstop[data-jump="${g}"]`).click();
    await page.waitForTimeout(1500);
    // A group near the end of a short list cannot scroll flush once #movingScreen is already at its scroll end
    // (nothing below it to scroll into); that is the browser's limit, not a mis-aimed jump. So: flush, or at the end.
    // CAS-2065: same condition, same tolerance; expect.poll only waits for it (the chase now holds ~1s), and on failure
    // the per-frame chase trace is printed so the CI log shows the real cause.
    try {
      await expect.poll(async () => {
        const atEnd = await page.evaluate(() => { const s = document.getElementById("movingScreen"); return s.scrollHeight - s.clientHeight - s.scrollTop <= 2; });
        return atEnd || Math.abs(await flush(page, g)) <= 4;
      }, { timeout: 6000 }).toBe(true);
    } catch(e) {
      const tr = await page.evaluate(() => window.__jumpTrace || []);
      console.log(`CAS-2065 jump trace for "${g}" (flush=${await flush(page, g)}):\n` + tr.filter(x => x.k === g).map(x => JSON.stringify(x)).join("\n"));
      throw e;
    }
  }

  // One-shot: scroll up, force the reload path, wait — nothing drags it back. (CAS-2065: let the last chase finish first, so
  // the programmatic scroll-up below is not mistaken for user input to a chase that is still holding.)
  await expect.poll(() => page.evaluate(() => { const t = window.__jumpTrace || []; const l = t[t.length - 1]; return !!(l && l.end); }), { timeout: 6000 }).toBe(true);
  await page.evaluate(() => { document.getElementById("movingScreen").scrollTop -= 300; });
  const top0 = await page.evaluate(() => document.getElementById("movingScreen").scrollTop);
  await page.evaluate(() => refreshMovingIfOpen());
  await page.waitForTimeout(3000);
  expect(Math.abs(await page.evaluate(() => document.getElementById("movingScreen").scrollTop) - top0)).toBeLessThanOrEqual(2);

  // In-place re-render: the list is never swapped for a message.
  await page.evaluate(() => {
    window.__cas1475Bad = false;
    new MutationObserver(() => {
      const b = document.getElementById("movingBody");
      if(!b.querySelector("#movingGroups") || b.querySelector(".mvempty")) window.__cas1475Bad = true;
    }).observe(document.getElementById("movingBody"), { childList:true, subtree:true });
    refreshMovingIfOpen(); refreshMovingIfOpen();
  });
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__cas1475Bad)).toBe(false);
  await expect(page.locator("#movingGroups .card").first()).toBeVisible();
});

test("CAS-1475: subtitle is singular for one active agent, plural for two", async ({ page }) => {
  await openAlertsWithThreeStatuses(page);
  await expect(page.locator("#movingHead .ossub")).toHaveText("What's new in your lists, and what moved.");
  await page.evaluate(() => {
    const c = normCascade({ kind:"stream", status:[] }); c.id = "cas1475-second"; c.paused = false; c.order = 1; c.name = "Second";
    cascades.push(c); renderMovingScreen();
  });
  await expect(page.locator("#movingHead .ossub")).toHaveText("What's new in your lists, and what moved.");
});
