// CAS-2300: proves the retired-screen-name drift check passes on the repo and bites on a re-added retired name.
import test from "node:test";
import assert from "node:assert/strict";
import { runRetiredNameChecks, loadRetiredInputs, scanText, screenTitles, RETIRED } from "../lint/retired-screen-names.mjs";

test("the committed repo names no retired screen", () => {
  assert.deepEqual(runRetiredNameChecks(loadRetiredInputs()), []);
});

test("current screen titles are scraped from the app", () => {
  const t = screenTitles(loadRetiredInputs().app);
  for (const n of ["Status tracking", "Notification Settings", "Languages", "Help"]) assert.ok(t.has(n), n);
});

test("proof it bites: a button re-added as 'Open Where & when' fails with file, line and text", () => {
  const inp = loadRetiredInputs();
  inp.app = inp.app.replace('label:"Open Status tracking"', 'label:"Open Where & when"');
  const v = runRetiredNameChecks(inp);
  assert.ok(v.some(x => /app_template\.html:\d+:/.test(x) && x.includes("Open Where & when")), v.join("\n"));
});

test("each retired name fails in a user-facing string, including the &amp; form", () => {
  for (const n of RETIRED) assert.equal(scanText(`const s = "Go to ${n}";`, "f.js", "js").length, 1, n);
  assert.equal(scanText('<p>Open Where &amp; when</p>', "f.html", "js").length, 1);
});

test("code comments, HTML comments and Python docstrings do not count", () => {
  assert.deepEqual(scanText("// the Watch On chip\n/* New cascades\n   Where & when */\n<!-- Watch On -->", "f.js", "js"), []);
  assert.deepEqual(scanText('"""Watch On buttons"""\n# Where & when\nx = 1', "f.py", "py"), []);
});

test("a retired name in an email template fails", () => {
  const inp = loadRetiredInputs();
  inp.emailFiles.push({ file: "monitor/emailer.py", kind: "py", text: 'body = "See New cascades in the app"' });
  assert.ok(runRetiredNameChecks(inp).some(x => x.includes("monitor/emailer.py:1:")));
});
