// CAS-2273: the "Your taste" Help article must list every answer the Rate menu offers, labelled as the
// app labels them (read from WATCH_STEPS and REVIEW_STEPS), so a renamed or added rating fails here.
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

test("Your taste article names every rating label from WATCH_STEPS and REVIEW_STEPS", () => {
  const watch = /const WATCH_STEPS = \[([\s\S]*?)\n\];/.exec(app)[1];
  const labels = [...watch.matchAll(/lbl:"([^"]+)"/g)].map(m => m[1]);
  const review = /const REVIEW_STEPS = \[\.\.\.WATCH_STEPS,([^\n]*)\];/.exec(app)[1];
  labels.push(...[...review.matchAll(/lbl:"([^"]+)"/g)].map(m => m[1]));
  assert.equal(labels.length, 6, "six rating labels in code");
  const body = article("your-taste");
  for (const l of labels) assert.ok(body.includes(l), `Your taste article names rating ${l}`);
  assert.ok(!/Disliked and Never/.test(body), "old 'Never' name for Will never is gone");
});
