// CAS-2300: retired-screen-name drift check. User-facing copy must not name a screen title the app no longer has.
//   1. Current screen titles are collected from app_template.html (each .uscreen's aria-label, each <h2 class="osh">).
//   2. RETIRED lists names that used to be screen titles ("Where & when" became "Status tracking", ...).
//   3. Any user-facing string in app_template.html, or in an email template under monitor/ or supabase/functions/,
//      that contains a retired name fails. Code comments (and Python docstrings) do not count.
//   4. Each failure prints file:line and the offending text.
// Exports runRetiredNameChecks() for tests/js/cas2300-retired-screen-names.test.mjs; run directly:
//   node tests/lint/retired-screen-names.mjs
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Names of screens the app no longer has. Matched case-sensitively; "&" also matches "&amp;".
export const RETIRED = ["Where & when you'll watch", "Where & when", "Watch On", "New cascades"];

// Screens that must still exist, so a broken title scrape cannot make the check pass by finding nothing.
export const EXPECTED_TITLES = ["Status tracking", "Notification Settings", "Languages", "Streaming Analysis",
  "Movie Invites", "Friends", "Help", "About", "Account"];

const blank = m => m.replace(/[^\n]/g, " ");   // keep line numbers: a stripped comment leaves its newlines

export function stripComments(text, kind) {
  if (kind === "py") {
    return text.replace(/(""")[\s\S]*?\1|(''')[\s\S]*?\2/g, blank).replace(/(^|[ \t])#.*$/gm, (m, p) => p + " ".repeat(m.length - p.length));
  }
  let t = text.replace(/<!--[\s\S]*?-->/g, blank).replace(/\/\*[\s\S]*?\*\//g, blank);
  return t.replace(/^[ \t]*\/\/.*$/gm, blank).replace(/([ \t])\/\/ .*$/gm, (m, p) => p + " ".repeat(m.length - 1));
}

export function screenTitles(app) {
  const titles = new Set();
  for (const m of app.matchAll(/class="uscreen"[^>]*\baria-label="([^"]+)"/g)) titles.add(m[1]);
  for (const m of app.matchAll(/<h2 class="osh">([^<]+)<\/h2>/g)) titles.add(m[1].trim());
  return titles;
}

const retiredRe = name => new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/&/g, "(?:&amp;|&)"));

export function scanText(text, file, kind) {
  const v = [];
  stripComments(text, kind).split(/\r?\n/).forEach((line, i) => {
    for (const name of RETIRED) {
      const m = line.match(retiredRe(name));
      if (m) { v.push(`[QA-DRIFT:RETIRED-NAME] ${file}:${i + 1}: user-facing text names retired screen "${name}": ${line.trim().slice(0, 160)}`); break; }
    }
  });
  return v;
}

export function runRetiredNameChecks(inp) {
  const v = [];
  const titles = screenTitles(inp.app);
  for (const t of EXPECTED_TITLES) if (!titles.has(t)) v.push(`[QA-DRIFT:RETIRED-NAME] expected current screen title "${t}" not found in app_template.html (title scrape broken or screen renamed: update EXPECTED_TITLES)`);
  for (const r of RETIRED) if (titles.has(r)) v.push(`[QA-DRIFT:RETIRED-NAME] "${r}" is listed retired but app_template.html still has a screen with that title`);
  v.push(...scanText(inp.app, "app_template.html", "js"));
  for (const f of inp.emailFiles) v.push(...scanText(f.text, f.file, f.kind));
  return v;
}

function walk(dir, exts, out = []) {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (n === "node_modules" || n === "tests" || n === "__pycache__" || n === "fixtures") continue;
    if (statSync(p).isDirectory()) walk(p, exts, out); else if (exts.some(e => n.endsWith(e))) out.push(p);
  }
  return out;
}

export function loadRetiredInputs(root = ROOT) {
  const emailFiles = [];
  // Email templates only: the monitor modules that build email bodies, and the edge functions (log lines in other
  // monitor modules are not member-facing).
  const EMAIL_PY = new Set(["emailer.py", "invitemail.py", "invitereply.py", "recap.py", "answer_links.py"]);
  for (const [dir, exts] of [["monitor", [".py"]], ["supabase/functions", [".ts"]]]) {
    if (!existsSync(path.join(root, dir))) continue;
    for (const p of walk(path.join(root, dir), exts).filter(p => !p.endsWith(".py") || (path.dirname(p) === path.join(root, "monitor") && EMAIL_PY.has(path.basename(p)))))
      emailFiles.push({ file: path.relative(root, p).replace(/\\/g, "/"), kind: p.endsWith(".py") ? "py" : "js", text: readFileSync(p, "utf8") });
  }
  return { app: readFileSync(path.join(root, "app_template.html"), "utf8"), emailFiles };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const t0 = Date.now();
  const v = runRetiredNameChecks(loadRetiredInputs());
  if (v.length) { console.error(v.join("\n")); console.error(`\nretired-screen-names: ${v.length} violation(s). Use the screen's current title.`); process.exit(1); }
  console.log(`retired-screen-names: ok (${Date.now() - t0}ms)`);
}
