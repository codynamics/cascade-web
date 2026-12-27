// CAS-2350: "film" is retired from every visible string of the built app (not flag-gated). Walks the built
// index.html — static markup (text, aria-label, title, placeholder, alt) and every string/template literal in the
// script, which is where every screen's text (Watch cards, list sheet, Taste, Alerts, Database, invite sheet, toasts,
// empty states) is produced — and fails naming the screen and line of any /\bfilms?\b/i offender.
// Out of scope by ticket: privacy policy, Help article bodies, About credits, tutorial/tour steps (CAS-2351).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const RE = /\bfilms?\b/i;
const SCREENS = [
  [/<div class="filmpage"|function cardTopHTML|function cardHTML/, "expanded card / film page"],
  [/function openOamMoodSheetFor|oamFind|wsheethd/, "list sheet"],
  [/function renderTaste|tnote|oaadj|function .*[Tt]aste/, "Taste"],
  [/function renderMoving|movingBody|alertBatches/, "Alerts"],
  [/function renderFind|findBody|openFindCollection/, "Database"],
  [/function .*[Ii]nvite|inviteBody|invempty/, "invite sheet"],
  [/function renderWatch|function .*Listing|groups/, "Watch"],
];
const EXCLUDED = [   // [start marker, end marker] — text owned by other tickets
  ["const PRIVACY_LEDE", "function privacyParaHTML"],
  ["const HELP_ARTICLES", "function helpArticlesFiltered"],
  ["const TOUR_STEPS", "// ---- GUIDED TOUR v2"],
  ["const TUT_P =", "function tutMadeMoodsSel"],
  ["const TUTORIAL_ROWS", "const TUT_FIND_SVG"],
  ['<div class="abcred" id="aboutCredits">', '<div class="flabel">Build</div>'],
];
const skip = [];
for (const [a, b] of EXCLUDED) {
  const i = html.indexOf(a), j = html.indexOf(b, i);
  assert.ok(i >= 0 && j > i, `exclusion anchor missing: ${a}`);
  skip.push([i, j]);
}
const skipped = p => skip.some(([a, b]) => p >= a && p < b);
const lineOf = p => html.slice(0, p).split("\n").length;
function screenAt(p) {
  const before = html.slice(Math.max(0, p - 6000), p);
  let best = ["", "app"], at = -1;
  for (const [re, name] of SCREENS) { const m = [...before.matchAll(new RegExp(re.source, "g"))].pop(); if (m && m.index > at) { at = m.index; best = [re, name]; } }
  return best[1];
}
const hits = [];
const CODE_PREV = /(?:^|[\s(,])(?:const|let|var|return|of|in|typeof|new|function|case|async|await|void|delete|else|yield)\s+$|[\w$.\/#=?&\[-]$|[(,]\s*$/;
const CODE_NEXT = /^(?:\s*(?:=|\.[A-Za-z]|\[|\(|:\S|\)\s*(?:\.|=>|\{)|,\s*[\w$.]+\s*[,)=]|\s+of\b|\s+in\b|\s*[-\/_]))/;
let inComment = false, inStyle = false, inHtmlComment = false;
const lines = html.split("\n");
let off = 0;
for (let ln = 0; ln < lines.length; ln++) {
  let line = lines[ln].replace(/\r$/, ""); const pos0 = off; off += lines[ln].length + 1;
  if (/<style[ >]/.test(line)) inStyle = true;
  if (inStyle) { if (/<\/style>/.test(line)) inStyle = false; continue; }
  if (inComment) { if (line.includes("*/")) inComment = false; continue; }
  if (inHtmlComment) { if (line.includes("-->")) inHtmlComment = false; continue; }
  if (/^\s*\/\*/.test(line) && !line.includes("*/")) { inComment = true; continue; }
  if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
  if (/<!--/.test(line) && !/-->/.test(line)) { inHtmlComment = true; }
  line = line.replace(/<!--.*?-->/g, m => " ".repeat(m.length)).replace(/<!--.*$/, m => " ".repeat(m.length))
             .replace(/(^|[;,){}\s])\/\/\s.*$/, "$1");
  for (const m of line.matchAll(/\bfilms?\b/gi)) {
    const before = line.slice(0, m.index), after = line.slice(m.index + m[0].length);
    if (CODE_PREV.test(before) || CODE_NEXT.test(after)) continue;
    if (!/^(?:\s+[A-Za-z’']|[.,;:!?)”'"<—…]|\$\{|\s*$|`|\s*[—–])/.test(after) && !/[\s"'`>“—]$/.test(before)) continue;
    if (/\b(?:films?|filmId|filmIds)\s*[,)]\s*(?:score|sortKey|mood|c|n)/.test(line.slice(m.index))) continue;
    if (/["']$/.test(before) && /^["']/.test(after) && before.slice(-1) === after[0]) continue;   // a bare key like "film", not prose
    if (skipped(pos0 + m.index)) continue;
    hits.push(`${screenAt(pos0 + m.index)} · line ${ln + 1}: ${line.trim().slice(0, 110)}`);
  }
}

test("CAS-2350 AC1: no visible text or aria-label in the built app says film/films", () => {
  assert.deepEqual(hits, [], "visible 'film' wording remains:\n" + hits.join("\n"));
});

test("CAS-2350 AC2: identifiers are untouched (user_films / film_watch count unchanged from before the ticket)", () => {
  const src = fs.readFileSync(path.join(ROOT, "app_template.html"), "utf8");
  assert.equal((src.match(/^.*(user_films|film_watch).*$/gm) || []).length, 58);
});
