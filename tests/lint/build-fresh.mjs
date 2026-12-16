// CAS-2206: fails when the committed index.html is not what a fresh build of app_template.html gives.
// Same comparison and same message as qa.yml's build-check job ("Fail if the committed build was stale"): changed
// lines other than the BUILD_INFO / BUILD_DATE stamps count as drift. The build runs in a throwaway copy of the
// tracked files, so no file in the working tree is changed.
// Used by `npm run test:lint` (before every push) and by deployed-smoke.yml (before the real-site check).
// Run directly: `node tests/lint/build-fresh.mjs`. Exports checkFresh(root) for tests/js/cas2206-build-fresh.test.mjs.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, "..", "..");

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
}

function pythonCmd() {
  for (const c of ["python", "python3", "py"]) if (run(c, ["--version"]).status === 0) return c;
  return null;
}

// Files to copy into the scratch dir: what git tracks, taken from the working tree (so uncommitted edits count).
// With no git (a copy made by a test), every file in the root except node_modules and .git.
function filesToCopy(root) {
  const r = run("git", ["ls-files", "-z"], { cwd: root });
  if (r.status === 0 && r.stdout) return r.stdout.split("\0").filter(Boolean);
  return null;
}

// -> { ok, drift, message, detail }
export function checkFresh(root = REPO) {
  const py = pythonCmd();
  if (!py) return { ok: false, drift: -1, message: "build-fresh: python not found, cannot build index.html" };
  const scratch = mkdtempSync(path.join(tmpdir(), "cas2206-"));
  try {
    const list = filesToCopy(root);
    if (list) {
      for (const f of list) {
        const src = path.join(root, f);
        if (!existsSync(src)) continue;
        mkdirSync(path.dirname(path.join(scratch, f)), { recursive: true });
        cpSync(src, path.join(scratch, f));
      }
    } else {
      cpSync(root, scratch, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(s) });
    }
    // build_html() directly: run_build_html()'s provider probe needs network and keys, and changes nothing in index.html
    const b = run(py, ["-c", "import poc_pipeline as p; p.build_html()"], { cwd: scratch });
    if (b.status !== 0) {
      return { ok: false, drift: -1, message: "build-fresh: the build itself failed", detail: (b.stderr || b.stdout || "").slice(-1500) };
    }
    const committed = path.join(root, "index.html");
    const fresh = path.join(scratch, "index.html");
    const d = run("git", ["diff", "--no-index", "-U0", "--", committed, fresh]);
    if (d.status === 0) return { ok: true, drift: 0, message: "index.html matches a fresh build" };
    const drift = d.stdout.split("\n")
      .filter((l) => /^[+-]/.test(l) && !/^[+-]{3}/.test(l) && !/BUILD_INFO|BUILD_DATE/.test(l)).length;
    if (drift > 0) {
      return { ok: false, drift, message: `index.html is ${drift} lines behind app_template.html - rebuild and commit it` };
    }
    return { ok: true, drift: 0, message: "index.html differs only by its build stamp / daily date, which is expected." };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = checkFresh(REPO);
  if (!r.ok) {
    console.error((process.env.GITHUB_ACTIONS ? "::error::" : "") + r.message);
    if (r.detail) console.error(r.detail);
    process.exit(1);
  }
  console.log("build-fresh: " + r.message);
}
