#!/usr/bin/env node
// CAS-2211: the push gate runs only the files named in package.json's `test:e2e`, so a browser test added
// (or changed) without being added to that list never ran before the ticket reached On Staging (CAS-2208).
// This prints, one per line, every tests/e2e/*.spec.mjs file added or changed since the last commit that
// passed the gate on staging and is not already in the list. qa.yml's e2e shards append them to the run.
//
// The comparison point is the last SUCCESSFUL qa.yml run on staging that is an ancestor of HEAD, so commits
// from earlier red or cancelled runs are all included. If none can be found, it compares with a safe older
// point (FALLBACK_COMMITS back, else the root) and says so on stderr: it never silently runs nothing.
// stdout is only the file list; every explanation goes to stderr.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve as pathResolve } from "node:path";

export const FALLBACK_COMMITS = 50;
const SPEC_RE = /^tests\/e2e\/[^/]+\.spec\.mjs$/;

// The spec paths named in a `test:e2e` script string.
export function listedSpecs(script){
  return (String(script).match(/tests\/e2e\/[^\s"']+\.spec\.mjs/g) || []);
}

// `git diff --name-status -M` output -> spec files to add. Added, modified, copied and the new side of a
// rename count; deleted ones and anything already listed do not.
export function selectExtraSpecs(nameStatus, listed){
  const have = new Set(listed);
  const out = new Set();
  for(const line of String(nameStatus).split(/\r?\n/)){
    if(!line.trim()) continue;
    const parts = line.split("\t");
    const code = parts[0][0];
    if(code === "D") continue;
    const file = parts[parts.length - 1];
    if(code !== "A" && code !== "M" && code !== "R" && code !== "C") continue;
    if(SPEC_RE.test(file) && !have.has(file)) out.add(file);
  }
  return [...out].sort();
}

// Newest-first successful run shas -> the first that is an ancestor of head (and is not head itself).
export function pickBase(runShas, head, isAncestor){
  for(const sha of runShas){
    if(sha && sha !== head && isAncestor(sha)) return sha;
  }
  return null;
}

function git(...args){ return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }

function main(){
  const log = (m) => console.error(`[gate-extra-specs] ${m}`);
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const listed = listedSpecs(pkg.scripts["test:e2e"]);
  const head = git("rev-parse", "HEAD").trim();

  let runShas = [];
  const repo = process.env.GITHUB_REPOSITORY;
  if(repo){
    try{
      const raw = execFileSync("gh", ["api", `repos/${repo}/actions/workflows/qa.yml/runs?branch=staging&status=success&per_page=30`,
        "--jq", ".workflow_runs[].head_sha"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      runShas = raw.split(/\s+/).filter(Boolean);
    }catch(e){ log(`could not list previous gate runs (${String(e.message).split("\n")[0]})`); }
  }else{
    log("GITHUB_REPOSITORY not set, cannot list previous gate runs");
  }
  const isAncestor = (sha) => {
    try{ git("merge-base", "--is-ancestor", sha, head); return true; }catch{ return false; }
  };
  let base = pickBase(runShas, head, isAncestor);
  if(base){
    log(`comparing with the last green gate commit ${base.slice(0, 7)}`);
  }else{
    try{ base = git("rev-parse", `${head}~${FALLBACK_COMMITS}`).trim(); }
    catch{ base = git("rev-list", "--max-parents=0", head).trim().split("\n")[0]; }
    log(`last green gate commit not found: comparing with the older point ${base.slice(0, 7)} (${FALLBACK_COMMITS} commits back, or the root)`);
  }
  const extra = selectExtraSpecs(git("diff", "--name-status", "-M", base, head, "--", "tests/e2e"), listed)
    .filter((f) => existsSync(f));
  log(extra.length ? `${extra.length} spec(s) outside the test:e2e list will also run: ${extra.join(", ")}` : "no added or changed specs outside the test:e2e list");
  for(const f of extra) console.log(f);
}

if(process.argv[1] && fileURLToPath(import.meta.url) === pathResolve(process.argv[1])) main();
