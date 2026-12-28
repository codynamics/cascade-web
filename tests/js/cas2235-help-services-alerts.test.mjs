// CAS-2235: the "Your services" and "Alerts" Help articles must describe what the app does. The Alerts article
// has to name every chip word the Alerts screen can show and every Period option, read from the code, so a
// change to either fails this gate until the article is updated.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const app = fs.readFileSync(path.join(ROOT, "app_template.html"), "utf8");

function article(slug){
  const i = app.indexOf(`{slug:"${slug}"`);
  assert.ok(i > 0, `article ${slug} exists`);
  const j = app.indexOf("\n  {slug:", i + 1);
  return app.slice(i, j > 0 ? j : i + 4000);
}

test("Alerts article names every chip word and every Period option", () => {
  const body = article("moving");
  const reminder = /const MOVING_REMINDER_CHIP = \{([^}]*)\}/.exec(app)[1];
  const chips = [...reminder.matchAll(/:\s*"([A-Z]+)"/g)].map(m => m[1]);
  const fn = /function movingChipLabel\(row\)\{([\s\S]*?)\n\}/.exec(app)[1];
  chips.push(...[...fn.matchAll(/"([A-Z]{3,})"/g)].map(m => m[1]));
  assert.deepEqual([...new Set(chips)].sort(), ["CHANGED", "NEW", "REMINDER", "SOON"], "chip words in code");
  for (const c of new Set(chips)) assert.ok(body.includes(c), `Alerts article names chip ${c}`);
  const win = /const MOVING_WINDOWS = \[([\s\S]*?)\n\];/.exec(app)[1];
  const labels = [...win.matchAll(/label:"([^"]+)"/g)].map(m => m[1]);
  assert.equal(labels.length, 4);
  for (const l of labels) assert.ok(body.includes(l), `Alerts article names Period option ${l}`);
  assert.ok(body.includes("Period"), "names the Period control");
  assert.ok(/starts on Today/.test(body) && /movingWindow="today"/.test(app));
});

test("Alerts article no longer claims two kinds of row, a named list, or a two-week window", () => {
  const body = article("moving");
  assert.ok(!/two kinds of row/.test(body));
  assert.ok(!/names the list/.test(body));
  assert.ok(!/two-week window/.test(body));
});

test("Your services article matches the list editor", () => {
  const body = article("your-services");
  assert.ok(!/window by window/.test(body));
  assert.ok(!/regardless of what any single list/.test(body));
  for (const w of ["STREAMING ON", "All my services", "All services I don't have", "Cinema and Rental stay empty"]  /* CAS-2388 */) {
    assert.ok(body.includes(w), `names ${w}`);
  }
  for (const w of ["STREAMING ON", "All my services", "All services I don't have", "Cinema and Rental stay empty", "Only show movies on my services"]) {
    assert.ok(app.includes(w), `control text "${w}" exists in the app`);
  }
});
