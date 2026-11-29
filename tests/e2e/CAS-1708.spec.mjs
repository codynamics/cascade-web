// CAS-1708 stage 1 (parts B): onboarding v2 copy and states not already pinned by CAS-1691 / CAS-1700 / CAS-1707.
// Every wait is on a settled state (#oafScreen:not([data-busy]), a heading), never a fixed sleep (CAS-1704).
import { test, expect } from "@playwright/test";
import { freshApp } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const tile = (page, who) => page.locator(`.whotile[data-who="${who}"]`);
const settled = page => expect(page.locator("#oafScreen:not([data-busy])")).toBeVisible();

async function toWho(page){
  await freshApp(page);
  await page.evaluate(() => window.oafOpen());
  await page.locator("#oafCta").click();                       // welcome -> who
  await expect(page.locator("#oafInner .osh")).toHaveText("Who watches movies with you?");
}

test("CAS-1708 B1: who tiles — Just me is Always on; partner and kids start Tap to add and toggle to ✓ Added and back", async ({ page }) => {
  await toWho(page);
  await expect(page.locator(".whotile[data-who]")).toHaveCount(3);
  await expect(tile(page, "you").locator(".whostat")).toHaveText("Always on");
  for(const who of ["partner", "children"]){
    await expect(tile(page, who).locator(".whostat")).toHaveText("Tap to add");
    await tile(page, who).click();
    await expect(tile(page, who).locator(".whostat")).toHaveText("✓ Added");
    await tile(page, who).click();
    await expect(tile(page, who).locator(".whostat")).toHaveText("Tap to add");
  }
  await expect(page.locator("#oafCta")).toBeDisabled();        // no age answered yet
  await page.locator('.agetile[data-val="18plus"]').click();
  await expect(page.locator("#oafCta")).toBeEnabled();
});

test("CAS-1708 B2: services step always shows the rental and streaming sections, and no Where step exists", async ({ page }) => {
  await toWho(page);
  await page.locator('.agetile[data-val="18plus"]').click();
  await page.locator("#oafCta").click();                       // who -> services
  await expect(page.locator("#oafInner .osh")).toHaveText("Which services do you have?");
  await expect(page.locator("#oafSvcStores")).toBeVisible();
  await expect(page.locator("#oafSvcSubs")).toBeVisible();
  await expect(page.locator(".svcsech")).toHaveText(["My Rental Services", "My Streaming Services"]);
  expect(await page.locator("#oafInner").innerText()).not.toMatch(/where do you watch/i);
});

test("CAS-1708 B3: favourite genres sub-line, and the done screen has no agent name, no Cinema/Rent/Stream row, and lists Cinema releases", async ({ page }) => {
  await toWho(page);
  const cta = page.locator("#oafCta");
  await page.locator('.agetile[data-val="18plus"]').click();
  await cta.click();                                           // who -> services
  await page.evaluate(() => { prefs.sub.clear(); prefs.sub.add([...SUB_SERVICES][0]); });
  await cta.click();                                           // services -> favourites (one service: no topSvc)
  await settled(page);
  await expect(page.locator("#oafInner .osh")).toHaveText("Your favourite genres");
  await expect(page.locator("#oafInner .ossub").first()).toHaveText("Switch on the genres you like. Make the ones you love a favourite.");
  await page.locator('.favcell[data-style="Drama"] .favbtn.check').click();
  await cta.click();                                           // favourites -> people
  await cta.click();                                           // people -> done
  await expect(page.locator("#oafInner .osh")).toHaveText("Your agent is ready.");
  await expect(page.locator("#oafInner .oafdsub")).toHaveText("Next: become a member and start watching.");
  await expect(page.locator("#oafInner .oafdtoldh").last()).toHaveText(/your agent is working for you/i);
  const rows = await page.locator("#oafInner .oafdtold .oafdrow").evaluateAll(els => els.map(e => e.className.replace(/oafdrow\s*/, "").trim()));
  expect(rows.every(r => r === "genres" || r === "svcs")).toBe(true);
  const text = await page.locator("#oafInner").innerText();
  expect(text).not.toMatch(/\b(cinema|rent|stream)\s*[:✓]/i);
  expect(text).not.toMatch(/Nova|name your agent/i);
  expect(await page.locator("#oafInner input").count()).toBe(0);
  const moods = await page.locator("#oafInner .oafdmood").allTextContents();
  expect(moods.map(t => t.trim())).toContain("Cinema releases");
  expect(moods.map(t => t.trim())).not.toContain("Latest and Best");
});

test("CAS-1708 B4: Become a member — CASCADE badge above a one-line heading; Check your email Change email still works", async ({ page }) => {
  await toWho(page);
  const cta = page.locator("#oafCta");
  await page.locator('.agetile[data-val="18plus"]').click();
  await cta.click();
  await page.evaluate(() => { prefs.sub.clear(); prefs.sub.add([...SUB_SERVICES][0]); });
  await cta.click();
  await settled(page);
  await page.locator('.favcell[data-style="Drama"] .favbtn.check').click();
  await cta.click();
  await cta.click();
  await expect(page.locator("#oafInner .osh")).toHaveText("Your agent is ready.");
  await page.evaluate(() => { window.CascadeAuth = Object.assign(window.CascadeAuth || {}, { enabled: true, status: "signed-out" }); });
  await cta.click();                                           // done -> membership
  const scr = page.locator("#membScreen");
  await expect(scr.locator(".membh")).toHaveText("Become a member");
  await expect(scr.locator("#membPill")).toHaveText("CASCADE");
  const [pill, head] = await Promise.all([scr.locator("#membPill").boundingBox(), scr.locator(".membh").boundingBox()]);
  expect(pill.y + pill.height).toBeLessThanOrEqual(head.y + 1);       // badge first, heading below it
  const lines = await scr.locator(".membh").evaluate(e => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight));
  expect(lines).toBeLessThanOrEqual(1.2);                             // the heading sits on one line
  expect(await scr.locator("h2", { hasText: /^Membership$/ }).count()).toBe(0);
  await expect(page.locator(".membcta")).toHaveText("Become a member");
  // Check your email: Continue, no Membership title, Change email returns to the email entry.
  await page.evaluate(() => membShowCodeState("someone@example.com"));
  await expect(scr.locator(".membh")).toHaveText("Check your email");
  await expect(page.locator(".membcta")).toHaveText("Continue");
  expect(await scr.locator("h2", { hasText: /^Membership$/ }).count()).toBe(0);
  await page.locator("#membChangeEmail").click();
  await expect(scr.locator(".membh")).toHaveText("Become a member");
  await expect(page.locator("#membEmail")).toBeVisible();
});
