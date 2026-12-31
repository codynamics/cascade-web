// CAS-2317: a member with an ACTIVE memberships row and no cascades rows must never be shown the web invite-only /
// promo-code screen — not on sign-in, not on reload, not under a slow memberships read, and not when the same tab was
// signed in to an account with no membership a moment earlier. A member with NO active membership must still get that
// screen (the CAS-1531 gate is unchanged). The screen is watched from page load by an init-script observer, not only
// looked at once at the end, so a flash that later clears still fails the test.
import { test, expect } from "@playwright/test";
import {
  admin, createTestUser, testEmail, recordRestRequests, gotoIntegrityFresh, signInFromSplash, signInFromAccountEntry,
} from "./helpers.mjs";

/** Installs (before every document, so it covers reloads) an observer that latches window.__inviteSeen the moment
 * #membScreen is open with the invite-only heading in it. */
async function watchInviteScreenFromLoad(page){
  await page.addInitScript(() => {
    window.__inviteSeen = false;
    const check = () => {
      const s = document.getElementById("membScreen");
      if(s && s.classList.contains("open") && document.getElementById("membInviteMsg")) window.__inviteSeen = true;
    };
    const start = () => {
      new MutationObserver(check).observe(document.documentElement, {
        subtree: true, childList: true, attributes: true, attributeFilter: ["class"],
      });
      check();
    };
    if(document.documentElement) start(); else document.addEventListener("DOMContentLoaded", start);
  });
}
const inviteSeen = page => page.evaluate(() => !!window.__inviteSeen);

/** A confirmed user with NO membership row at all (createTestUser comps one, so remove it). */
async function createNonMember(email){
  const user = await createTestUser(email);
  const { error } = await admin.from("memberships").delete().eq("user_id", user.id);
  if(error) throw new Error(`remove membership(${email}) failed: ${error.message}`);
  return user;
}

/** Wait until the page has made, and got an answer to, its memberships read, then give the gate a beat to act. */
async function settleMembershipGate(page, requests){
  await expect.poll(() => requests.some(r => r.table.startsWith("memberships") && r.finishedAt), { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(1_500);
}

async function activeMemberWithNoLists(tag){
  const email = testEmail(tag);
  const user = await createTestUser(email);   // comped: ACTIVE memberships row, expires 2099
  const { data: m } = await admin.from("memberships").select("status,expires_at").eq("user_id", user.id).maybeSingle();
  expect(m && m.status).toBe("active");
  const { data: c } = await admin.from("cascades").select("id").eq("user_id", user.id);
  expect(c).toEqual([]);   // the point of the case: an active member who has saved no lists
  return { email, user };
}

test("CAS-2317 case 1: an active member with no lists never sees the invite-only screen, on sign-in or on reload", async ({ page }) => {
  const { email } = await activeMemberWithNoLists("cas2317-c1");
  await gotoIntegrityFresh(page);
  await watchInviteScreenFromLoad(page);
  const requests = recordRestRequests(page);
  await signInFromSplash(page, email);
  await settleMembershipGate(page, requests);
  expect(await inviteSeen(page), "invite-only screen shown after sign-in").toBe(false);

  // CAS-2338: attach the recorder BEFORE reloading; page.reload() resolves at load, by which time a fast memberships
  // read can already have finished, so a recorder attached afterwards never sees it and the settle poll times out.
  const afterReload = recordRestRequests(page);
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.CascadeAuth && window.CascadeAuth.status), { timeout: 30_000 }).toBe("signed-in");
  await settleMembershipGate(page, afterReload);
  expect(await inviteSeen(page), "invite-only screen shown during/after reload").toBe(false);
  // #membInviteMsg is static markup that is always in the DOM (CI run 50893411644 saw count 1); what must be false is that it is SHOWN
  await expect(page.locator("#membScreen.open #membInviteMsg")).toHaveCount(0);
  await expect(page.locator("#membInviteMsg")).toBeHidden();
});

test("CAS-2317 case 2: a reload with a slow memberships read still never shows the invite-only screen", async ({ page }) => {
  const { email } = await activeMemberWithNoLists("cas2317-c2");
  await gotoIntegrityFresh(page);
  await watchInviteScreenFromLoad(page);
  await signInFromSplash(page, email);
  await page.waitForTimeout(1_000);

  await page.route("**/rest/v1/memberships*", async route => {
    await new Promise(r => setTimeout(r, 4_000));
    await route.continue();
  });
  // CAS-2435: attach the recorder BEFORE reloading (same race as CAS-2338): page.reload() resolves at load, and a
  // recorder attached afterwards can miss the memberships request, so the settle poll times out.
  const requests = recordRestRequests(page);
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.CascadeAuth && window.CascadeAuth.status), { timeout: 30_000 }).toBe("signed-in");
  await settleMembershipGate(page, requests);
  expect(await inviteSeen(page), "invite-only screen shown while the memberships read was slow").toBe(false);
});

test("CAS-2317 case 3: signing out of a non-member and into a member in the same tab never shows the invite-only screen to the member", async ({ page }) => {
  const nonMember = testEmail("cas2317-c3-none");
  await createNonMember(nonMember);
  const { email: memberEmail } = await activeMemberWithNoLists("cas2317-c3-member");

  await gotoIntegrityFresh(page);
  await watchInviteScreenFromLoad(page);
  const requests = recordRestRequests(page);
  await signInFromSplash(page, nonMember);
  await settleMembershipGate(page, requests);
  // the non-member is held, as designed
  await expect(page.locator("#membScreen.open #membInviteMsg")).toBeVisible({ timeout: 15_000 });
  await page.locator("#membSignOutBtn").click();
  await expect.poll(() => page.evaluate(() => window.CascadeAuth.status), { timeout: 15_000 }).toBe("signed-out");

  await page.evaluate(() => { window.__inviteSeen = false; });   // only what the MEMBER is shown counts from here
  const requests2 = recordRestRequests(page);
  await signInFromAccountEntry(page, memberEmail);   // no reload: the splash is covered by onboarding after a sign-out
  await settleMembershipGate(page, requests2);
  expect(await inviteSeen(page), "invite-only screen shown to the member after the non-member signed out").toBe(false);
  // #membInviteMsg is static markup that is always in the DOM (CI run 50893411644 saw count 1); what must be false is that it is SHOWN
  await expect(page.locator("#membScreen.open #membInviteMsg")).toHaveCount(0);
  await expect(page.locator("#membInviteMsg")).toBeHidden();
});

test("CAS-2317 AC2: an account with NO active membership still gets the invite-only screen, and again after a reload", async ({ page }) => {
  const email = testEmail("cas2317-ac2");
  await createNonMember(email);
  await gotoIntegrityFresh(page);
  const requests = recordRestRequests(page);
  await signInFromSplash(page, email);
  await settleMembershipGate(page, requests);
  await expect(page.locator("#membScreen.open #membHead")).toHaveText("Cascade on the web is invite-only");
  await expect(page.locator("#membSignOutBtn")).toBeVisible();

  await page.reload();
  await expect(page.locator("#membScreen.open #membHead")).toHaveText("Cascade on the web is invite-only", { timeout: 30_000 });
});
