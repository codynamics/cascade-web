// CAS-2268: the areas spec is no longer one serial group, so one failed area does not skip the rest. Playwright
// restarts its worker after any failed test, which re-runs beforeAll; this file carries the one signed-in account
// (and the page errors / sign-in code calls counted so far) from one worker to the next so the run still signs up ONCE.
// The file is keyed by the runner process (the parent of every worker), so two runs never share it.
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const stateFile = (key = process.ppid) => join(tmpdir(), `cascade-areas-state-${key}.json`);

export function loadState(file){
  try{ return JSON.parse(readFileSync(file, "utf8")); }catch(e){ return null; }
}
export function saveState(file, state){
  writeFileSync(file, JSON.stringify(state));
}
export function clearState(file){
  try{ rmSync(file, { force: true }); }catch(e){}
}
