// CAS-2206: test:lint fails on a stale index.html, and deployed-smoke refuses to record Pass for one.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { checkFresh } from "../lint/build-fresh.mjs";

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function copyRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), "cas2206-t-"));
  const r = spawnSync("git", ["ls-files", "-z"], { cwd: REPO, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  for (const f of r.stdout.split("\0").filter(Boolean)) {
    const src = path.join(REPO, f);
    if (!existsSync(src)) continue;
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    cpSync(src, path.join(dir, f));
  }
  return dir;
}
function py(args, cwd) {
  for (const c of ["python", "python3", "py"]) {
    const r = spawnSync(c, args, { cwd, encoding: "utf8" });
    if (r.status === 0) return r;
  }
  assert.fail("python not available");
}

test("AC1: edited template with no rebuild fails with the stale-build message; after the build it passes", () => {
  const dir = copyRepo();
  try {
    py(["-c", "import poc_pipeline as p; p.build_html()"], dir); // start from a fresh build
    assert.equal(checkFresh(dir).ok, true, "a fresh build passes");
    appendFileSync(path.join(dir, "app_template.html"), "\n<!-- CAS-2206 stale-build probe -->\n");
    const stale = checkFresh(dir);
    assert.equal(stale.ok, false);
    assert.match(stale.message, /index\.html is \d+ lines behind app_template\.html - rebuild and commit it/);
    py(["-c", "import poc_pipeline as p; p.build_html()"], dir);
    assert.equal(checkFresh(dir).ok, true, "passes again once index.html is rebuilt");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("AC1: checking does not change the working tree", () => {
  const dir = copyRepo();
  try {
    const before = readFileSync(path.join(dir, "index.html"), "utf8");
    const bi = readFileSync(path.join(dir, "build-info.js"), "utf8");
    checkFresh(dir);
    assert.equal(readFileSync(path.join(dir, "index.html"), "utf8"), before);
    assert.equal(readFileSync(path.join(dir, "build-info.js"), "utf8"), bi);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("AC1: test:lint runs the check", () => {
  const pkg = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8"));
  assert.match(pkg.scripts["test:lint"], /tests\/lint\/build-fresh\.mjs/);
});

test("AC2: deployed-smoke checks the build before the real-site run, and a stale one records no Pass", () => {
  const wf = readFileSync(path.join(REPO, ".github/workflows/deployed-smoke.yml"), "utf8");
  const iFresh = wf.indexOf("id: fresh");
  const iSmoke = wf.indexOf("id: smoke");
  assert.ok(iFresh > 0 && iFresh < iSmoke, "the freshness step comes before the smoke step");
  assert.match(wf, /node tests\/lint\/build-fresh\.mjs/);
  assert.match(wf, /steps\.fresh\.outcome == 'success'/, "the smoke step only runs on a fresh build");
  assert.match(wf, /steps\.fresh\.outcome }}" = "failure"/, "the record step handles a stale build");
  // dry run of the recording step's decision: stale -> no report file read, status failure (a Fail, never a Pass)
  const rec = wf.slice(wf.indexOf("Record results in cascade-qa"));
  assert.match(rec, /STALE BUILD/);
  assert.match(rec, /steps\.fresh\.outcome[\s\S]*?REPORT=""/);
});
