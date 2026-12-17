// CAS-2259: proves the shared uncaught-error check — a page that throws is reported, a clean page is not, and the
// ignore lists behave. The check itself is createAppErrorCheck (tests/e2e/helpers.mjs); this feeds it real
// pageerror events from a real browser page, so a regression in how it reads them shows up here.
import { test, expect } from "@playwright/test";
import { createAppErrorCheck, freshApp } from "./helpers.mjs";

async function errorsFrom(page, html, opts = {}){
  const reports = [];
  const check = createAppErrorCheck({ spec: "x.spec.mjs", title: "t", report: t => reports.push(t), ...opts });
  page.on("pageerror", e => check.onError(e));
  await page.setContent(html);
  await page.waitForTimeout(300);
  return { reports, check };
}

test("CAS-2259 AC3: a page that throws is reported with its message and first stack line", async ({ page }) => {
  const { reports } = await errorsFrom(page, `<script>function boom(){ throw new Error("kaboom-2259"); } boom();</script>`);
  expect(reports).toHaveLength(1);
  expect(reports[0]).toContain("kaboom-2259");
  expect(reports[0]).toMatch(/first stack line: .*boom/);
});

test("CAS-2259 AC3: an unhandled promise rejection is reported", async ({ page }) => {
  const { reports } = await errorsFrom(page, `<script>Promise.reject(new Error("rejected-2259"));</script>`);
  expect(reports.join("\n")).toContain("rejected-2259");
});

test("CAS-2259 AC3: a clean page is not reported", async ({ page }) => {
  const { reports } = await errorsFrom(page, `<script>var ok = 1 + 1;</script><p>fine</p>`);
  expect(reports).toEqual([]);
});

test("CAS-2259 AC2: a network-noise error is ignored; a listed known error is ignored and a missing one is stale", async ({ page }) => {
  const noise = [{ match: /noisy-2259/, reason: "test" }];
  const known = [
    { spec: "x.spec.mjs", test: "t", match: /known-2259/, bug: "CAS-1", reason: "test" },
    { spec: "x.spec.mjs", test: "t", match: /gone-2259/, bug: "CAS-2", reason: "test" },
  ];
  const { reports, check } = await errorsFrom(page,
    `<script>setTimeout(()=>{throw new Error("noisy-2259")},0);setTimeout(()=>{throw new Error("known-2259")},0);</script>`, { noise, known });
  expect(reports).toEqual([]);
  expect(check.staleKnown().map(k => k.bug)).toEqual(["CAS-2"]);
});

// AC1: marked test.fail() — Playwright passes it only if the body FAILS. The body boots through the shared helper
// and then lets the app throw; the only thing that can fail it is the watch installed by gotoFresh. If the watch
// were not wired, nothing would fail and this test would go red ("expected to fail, but passed").
test("CAS-2259 AC1: a test that boots through freshApp fails when the app throws", async ({ page }) => {
  test.fail();
  await freshApp(page);
  await page.evaluate(() => { setTimeout(() => { throw new Error("from-the-app-2259"); }, 0); });
  await page.waitForTimeout(300);
});

// ...and the same boot with no throw passes, so the watch does not fail clean tests.
test("CAS-2259 AC1: a test that boots through freshApp and throws nothing passes", async ({ page }) => {
  await freshApp(page);
  await page.waitForTimeout(300);
});
