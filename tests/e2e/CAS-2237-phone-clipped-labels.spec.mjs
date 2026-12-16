// CAS-2237: one phone-width (390px) walk of the main screens that fails, naming the screen and the text,
// when a fixed label is cut off. "Cut off" = a visible button / chip / tab / switch whose text is wider than a
// box between the text and the control's edge that hides the overflow (overflow hidden/clip, ellipsis included),
// or an input/textarea whose placeholder is wider than its content box. Scroll rows (overflow auto/scroll)
// are not hiding anything - the person can scroll them - so they do not count.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

// Content that people or the film data supply may be shortened (ellipsis) on purpose. Kept explicit and
// narrow: a selector here exempts only that element's own text, never a whole screen.
const SUPPLIED_CONTENT = [
  [".ctitle, .ftitle, .mtitle, .ptitle, .title", "film titles come from the catalogue"],
  [".oamsecsum", "section summaries restate the person's own picks (list names, genres, search phrase)"],
  ["#watchMoodTabs .moodtab, .moodtab", "list names are typed by the person"],
  [".pname, .fname, .fname *, .invname, .invname *", "friend names and invite names are typed by people"],
  [".oasubs, .oasubs *", "genre / sub-genre lists are catalogue content"],
  [".syn, .synopsis, .cast, .dir", "synopsis, cast and directors come from the film data"],
  ["#helpScreen .hbody, #helpScreen .hbody *", "help article prose is paragraph text, not a control label"],
  [".acctemail, .acctemail *", "the signed-in email address is supplied by the person"],
  [".savetxt", "service name and rent/buy price in the green/grey save line come from the catalogue; CAS-373 made them ellipsise on purpose rather than wrap"],
];

// Real faults this walk found that are raised as their own Bugs (CAS-2237: "don't weaken the test"). Each entry is
// matched by screen prefix + exact text; the test also FAILS if a listed fault no longer reproduces, so the entry
// must be deleted in the same commit that fixes the Bug.
const KNOWN_FAULTS = [
  { bug: "CAS-2238", screen: "List editor", text: "Adventure", note: "genre name in the list editor's genre grid cut to 80px at 390px" },
  { bug: "CAS-2238", screen: "List editor", text: "Documentary", note: "genre name in the list editor's genre grid cut to 80px at 390px" },
  { bug: "CAS-2239", screen: "Watch closed card (rated Watch Again)", text: "Add to list", note: "82px of text in a 77px box when the Rate label is 'Watch Again' (CI font only)" },
];

// Runs inside the page: returns [{ where, text, why }] for every clipped label under `rootSel`.
function scanClipped(rootSel, supplied) {
  const root = document.querySelector(rootSel);
  if (!root) return { hits: [{ text: "(screen missing)", why: "root " + rootSel + " not found", tag: "-" }], checked: 0 };
  const CONTROL = "button, [role=button], [role=tab], [role=switch], [role=menuitem], a[href], summary, label, .chip, .ctl, .modechip, .navitem, .urow, .tab, .seg, .pickerbtn";
  const exempt = el => supplied.some(([sel]) => { try { return el.closest(sel) || el.matches(sel); } catch (e) { return false; } });
  const visible = el => {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const out = [];
  let checked = 0;
  const seen = new Set();
  const push = (el, text, why) => {
    const key = text + "|" + why;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ text, why, tag: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).join(".") : "") });
  };
  const hides = cs => ["hidden", "clip"].includes(cs.overflowX) || cs.textOverflow === "ellipsis";
  for (const ctl of root.querySelectorAll(CONTROL)) {
    if (!visible(ctl)) continue;
    let anyVisibleAncestor = true;
    for (let p = ctl; p && p !== document.body; p = p.parentElement) if (!visible(p)) { anyVisibleAncestor = false; break; }
    if (!anyVisibleAncestor) continue;
    const walker = document.createTreeWalker(ctl, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.nodeValue.replace(/\s+/g, " ").trim();
      if (!text) continue;
      const host = n.parentElement;
      if (!host || exempt(host) || !visible(host)) continue;
      checked++;
      const range = document.createRange();
      range.selectNodeContents(n);
      const tr = range.getBoundingClientRect();
      if (tr.width === 0) continue;
      // every box from the text up to the control (and the control itself) that hides overflow
      for (let b = host; b; b = b.parentElement) {
        const cs = getComputedStyle(b);
        if (hides(cs)) {
          const br = b.getBoundingClientRect();
          const padL = parseFloat(cs.paddingLeft) || 0, padR = parseFloat(cs.paddingRight) || 0;
          const left = br.left + (parseFloat(cs.borderLeftWidth) || 0) + (cs.textOverflow === "ellipsis" ? padL : 0);
          const right = br.right - (parseFloat(cs.borderRightWidth) || 0) - (cs.textOverflow === "ellipsis" ? padR : 0);
          // 1px tolerance: text widths are fractional, boxes round
          if (tr.right > right + 1 || tr.left < left - 1) {
            push(b, text, `text ${Math.round(tr.width)}px wide, ${b === host ? "its" : "an ancestor's"} box hides overflow at ${Math.round(right - left)}px`);
            break;
          }
        }
        if (b === ctl) break;
      }
    }
  }
  // inputs: the placeholder must fit the content box
  const ctx = document.createElement("canvas").getContext("2d");
  for (const inp of root.querySelectorAll("input[placeholder], textarea[placeholder]")) {
    if (!visible(inp) || exempt(inp)) continue;
    checked++;
    const cs = getComputedStyle(inp);
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const w = ctx.measureText(inp.getAttribute("placeholder")).width;
    const content = inp.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    if (inp.tagName === "INPUT" && w > content + 1) push(inp, inp.getAttribute("placeholder"), `placeholder ${Math.round(w)}px wide, content box ${Math.round(content)}px`);
  }
  return { hits: out, checked };
}

const found = [];
// Measurement only: shut every screen layer so the next screen opens on a clean page.
async function closeAll(page) {
  await page.evaluate(() => {
    screenResume = null;
    document.querySelectorAll(".uscreen.open, .modal.open, #onbStep.open").forEach(el => el.classList.remove("open"));
    if (typeof lockBodyScroll === "function") lockBodyScroll(false);
  });
}
async function scan(page, screen, rootSel) {
  const { hits, checked } = await page.evaluate(([f, sel, supplied]) => new Function("return " + f)()(sel, supplied), [scanClipped.toString(), rootSel, SUPPLIED_CONTENT]);
  // a walk that looked at nothing proves nothing
  if (checked === 0) found.push(`${screen}: nothing was measured under ${rootSel}`);
  for (const h of hits) found.push(`${screen}: "${h.text}" - ${h.why} [${h.tag}]`);
  return hits;
}

test("CAS-2237: no fixed label or placeholder is cut off at 390px on any main screen", async ({ page }) => {
  await guestOnboarded(page);
  await page.evaluate(() => {
    window.__real = { notify: filmNotifyState, src: filmWatchSource };
  });

  // ---- Watch: closed card in every state, then an open card -------------------------------------------
  const cardStates = await page.evaluate(() => [
    { name: "Alert" }, { name: "Can Watch" },
    ...Object.keys(WATCH_LEVEL_SHORT_LABEL).map(k => ({ name: `level ${WATCH_LEVEL_SHORT_LABEL[k]}`, key: k })),
    ...WATCH_STEPS.map(s => ({ name: `rated ${s.lbl}`, rating: s.key })),
  ]);
  for (const s of cardStates) {
    await page.evaluate(({ s }) => {
      oneAgentCriteria = () => ({ styles: {} });
      oamFilmHandTouched = () => false;
      oamMoodsForFilm = () => [];
      const real = window.__real;
      filmNotifyState = s.name === "Can Watch" ? () => ({ on: 1, total: 1, current: true, key: null })
        : s.key ? () => ({ on: 1, total: 1, current: false, key: s.key }) : real.notify;
      filmWatchSource = s.key ? () => "manual" : real.src;
      const id = MOVIES[0].tmdb_id;
      window.__rated = id;
      // no verdict unless this state is a rated one, so the default "Rate" word is measured too
      [watched, disliked, blocked, indifferent, wowed, enjoyed].forEach(set => set.delete(id));
      if (s.rating) setOpinion(id, s.rating);
      document.getElementById("groups")?.remove();
      const host = document.createElement("div");
      host.id = "groups";
      host.innerHTML = cardHTML(MOVIES[0]);
      document.body.prepend(host);
    }, { s });
    await scan(page, `Watch closed card (${s.name})`, "#groups");
  }
  // The real Watch listing, closed and with the first card open.
  await page.reload();
  await guestOnboarded(page);
  await scan(page, "Watch listing (closed cards)", "#groups");
  await page.evaluate(() => { const c = document.querySelector("#groups .card[data-id], #groups .card"); const id = c && (c.dataset.id || c.dataset.cid); if (id) toggleExpand(Number(id)); });
  await scan(page, "Watch listing (open card)", "#groups");

  // ---- Alerts, Database ---------------------------------------------------------------------------------
  await page.locator("#movingBtn").click();
  await expect(page.locator("#movingScreen")).toHaveClass(/open/);
  await scan(page, "Alerts", "#movingScreen");
  await page.evaluate(() => { document.querySelector("#movingScreen .osback")?.click(); });
  await page.locator("#findBtn").click();
  await expect(page.locator("#findScreen")).toHaveClass(/open/);
  await scan(page, "Database", "#findScreen");
  await page.evaluate(() => { document.querySelector("#findScreen .osback")?.click(); });

  // ---- Taste (closed, then one genre open) -------------------------------------------------------------
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await scan(page, "Taste (closed)", "#agentsScreen");
  const genre = await page.evaluate(() => { const b = document.querySelector("#agentsScreen .oarowleft"); if (!b) return null; b.click(); return b.textContent.trim(); });
  if (genre) await scan(page, "Taste (one genre open)", "#agentsScreen");
  await page.evaluate(() => { document.querySelector("#agentsScreen .osback")?.click(); });

  // ---- the list editor, each section open --------------------------------------------------------------
  await page.evaluate(() => {
    const m = watchMoods.find(x => x && x.id !== "releases") || oamMoodsListReal()[0];
    window.openOamMoodSheetFor(m ? m.id : "releases");
  });
  await expect(page.locator("#watchSheet")).toHaveClass(/open/);
  for (const key of ["primary", "svc", "how", "more", "pos"]) {
    const has = await page.locator(`#watchSheetBody .oamsec[data-sec="${key}"]`).count();
    if (!has) continue;
    await page.evaluate(k => { if (!oamSecOpen.has(k)) window.oamToggleSec(k); }, key);
    await scan(page, `List editor (section ${key} open)`, "#watchSheet");
  }
  await page.evaluate(() => { document.querySelector("#watchSheet .watchsheetclose, #watchSheet [onclick*='closeWatchSheet']")?.click(); if (typeof closeWatchSheet === "function") closeWatchSheet(); });

  // ---- the Menu screens ---------------------------------------------------------------------------------
  const menu = [
    ["Settings", "settings", "#settingsScreen"],
    ["Friends", "friends", "#friendsScreen"],
    ["Movie Invites", "invites", "#invitesScreen"],
    ["Recommend Cascade", "recommend", "#recommend"],
    ["Tutorials", "tutorials", "#tutorialsScreen"],
    ["Help", "help", "#helpScreen"],
    ["About", "about", "#aboutScreen"],
    ["Account", "account", "#accountScreen"],
    ["My Streaming Services", "services", "#onbStep"],
  ];
  for (const [name, key, sel] of menu) {
    await page.evaluate(k => window.navMenuGo(k), key);
    await page.waitForTimeout(250);
    const root = sel || await page.evaluate(() => { const o = [...document.querySelectorAll(".uscreen.open, .modal.open, .sheet.open, .onbstep.open, #recommendScreen.open")].pop(); return o ? "#" + o.id : "body"; });
    await scan(page, name, root);
    await closeAll(page);
  }
  // Settings rows that open their own screen.
  for (const [name, row, sel] of [["Status tracking", "Status tracking", "#wwScreen"], ["Notification Settings", "Notification Settings", "#notifyScreen"]]) {
    await page.evaluate(() => window.navMenuGo("settings"));
    await page.locator("#settingsScreen .urow", { hasText: row }).click();
    await page.waitForTimeout(250);
    await scan(page, name, sel);
    await closeAll(page);
  }

  const known = new Set(), fresh = [];
  for (const f of found) {
    const k = KNOWN_FAULTS.find(x => f.startsWith(x.screen) && f.includes(`"${x.text}"`));
    if (k) known.add(k); else fresh.push(f);
  }
  const gone = KNOWN_FAULTS.filter(k => !known.has(k)).map(k => `${k.bug}: "${k.text}" on ${k.screen} no longer reproduces - delete it from KNOWN_FAULTS`);
  expect(fresh, `cut-off labels:\n${fresh.join("\n")}`).toEqual([]);
  expect(gone).toEqual([]);
});
