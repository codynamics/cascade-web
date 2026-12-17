// CAS-2271: the film card control is called "Alert" (CAS-1408). Help articles and the Status tracking intro must
// not send the member to a control called "Watch On", and the renamed article must name the button's labels.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const app = fs.readFileSync(path.join(ROOT, "app_template.html"), "utf8");
const start = app.indexOf("const HELP_ARTICLES = [");
const end = app.indexOf("\n];", start);
assert.ok(start > 0 && end > start, "HELP_ARTICLES found");
const articles = app.slice(start, end);

test("no Help article says Watch On", () => {
  assert.ok(!/Watch On/.test(articles), "HELP_ARTICLES title, summary or body contains Watch On");
});

test("Status tracking intro says Alert, not Watch On", () => {
  const fn = /function renderWhereWhen\(\)\{([\s\S]*?)\n\}/.exec(app)[1];
  assert.ok(!/Watch On/.test(fn));
  assert.ok(/Alert/.test(fn));
});

test("setup copy near the Notify section uses Alert and agrees in number", () => {
  const i = app.indexOf("when it arrives in the level you've set Alert for");
  assert.ok(i > 0);
  assert.ok(!/\btell you when it arrives/.test(app));
});

test("the renamed article names Alert and Can Watch, and both are labels in notifyChipHTML()", () => {
  const i = app.indexOf('{slug:"watch-on-and-overrides"');
  assert.ok(i > 0, "slug kept");
  const j = app.indexOf("\n  {slug:", i + 1);
  const art = app.slice(i, j);
  assert.ok(art.includes("Alert") && art.includes("Can Watch"));
  const fn = /function notifyChipHTML\(([\s\S]*?)\n\}\n/.exec(app)[0];
  assert.ok(fn.includes('"Can Watch"'), "Can Watch is a chip label");
  assert.ok(fn.includes('"Alert"'), "Alert is a chip label");
});
