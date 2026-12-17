// CAS-2268: proves the areas spec's pattern without the real site: one failed area (REAL-040) is its own Fail, every later
// area still runs, the one-time "sign-up" runs once, and the last case (REAL-999) sees state carried across the restart.
// Run: npx playwright test -c tests/e2e-deployed/isolation/playwright.config.mjs
import { test, expect } from "@playwright/test";
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stateFile, loadState, saveState, clearState } from "../area-state.mjs";

const STATE = stateFile();
const SIGNUPS = join(tmpdir(), `cascade-areas-isolation-signups-${process.ppid}.log`);
test.describe("isolation", () => {
  let n = 0, finished = false;
  test.beforeAll(async () => {
    const prior = loadState(STATE);
    if(prior){ n = prior.n; return; }
    appendFileSync(SIGNUPS, "signup\n");
    saveState(STATE, { n: 0 });
  });
  test.afterEach(() => saveState(STATE, { n: ++n }));
  test.afterAll(() => { if(finished){ clearState(STATE); rmSync(SIGNUPS, { force: true }); } });
  test("REAL-030 first", () => {});
  test("REAL-040 fails on purpose", () => { expect(1, "REAL-040 stuck click").toBe(2); });
  test("REAL-050 later area 1", () => { expect(loadState(STATE).n).toBeGreaterThan(0); });
  test("REAL-060 later area 2", () => {});
  test("REAL-999 last", () => {
    finished = true;
    expect(readFileSync(SIGNUPS, "utf8").trim().split("\n").length, "one sign-up only").toBe(1);
    expect(n, "state carried across the worker restart").toBe(4);
  });
});
