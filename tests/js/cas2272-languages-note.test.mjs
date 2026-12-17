// CAS-2272: the note at the foot of Languages is one sentence about the list editor. It must not mention
// "New cascades" or "system defaults", and each control it names must be a label in the list editor's code.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const app = fs.readFileSync(path.join(ROOT, "app_template.html"), "utf8");
const fn = /function renderLanguages\(\)\{([\s\S]*?)\n\}\n/.exec(app)[1];
const note = /<p class="ucap"[^>]*>([\s\S]*?)<\/p>/.exec(fn)[1].replace(/\s+/g, " ");

test("Languages note does not describe new cascades or system defaults", () => {
  assert.ok(!/New cascades/i.test(note), note);
  assert.ok(!/system defaults/i.test(note), note);
});

test("each control the Languages note names is a label in the list editor", () => {
  const m = /^(.*?) are set per list, from Edit list/.exec(note);
  assert.ok(m, "note names its controls: " + note);
  const names = m[1].split(/,| and /).map(s => s.trim()).filter(Boolean);
  assert.equal(names.length, 3, names.join("|"));
  const i = app.indexOf("briefing: {");
  const editor = app.slice(app.lastIndexOf("function stylesListCardHTML"), app.lastIndexOf("function stylesListCardHTML") + 1500)
    + app.slice(app.indexOf("function ageRatingCardHTML"), app.indexOf("function ageRatingCardHTML") + 400)
    + app.slice(app.indexOf("function yearsCardHTML"), app.indexOf("function yearsCardHTML") + 800);
  assert.ok(i > 0);
  for (const n of names) assert.ok(editor.includes(`>${n}<`) || editor.includes(`"${n}"`), `${n} is a list editor label`);
});
