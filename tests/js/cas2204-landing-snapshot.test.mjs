// CAS-2204: the landing snapshot sanitiser/packer — handlers, scripts and inner ids are stripped; the saved markup
// stays under 60 KB by dropping cards.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
const bytes = s => Buffer.byteLength(s, "utf8");

test("CAS-2204 AC1: onclick, <script>, id and aria-pressed/expanded are stripped; classes and text survive", () => {
  const dirty = `<div class="card" id="card-1" onclick="x()"><script>alert(1)</script><button class="b" aria-pressed="true" aria-expanded="false" onmouseover='y()' title="my id=3 onclick=z">Go</button><a href="javascript:evil()">l</a><span data-id="7">ok</span></div>`;
  const out = E.landingSnapshotSanitize(dirty);
  assert.ok(!/onclick|onmouseover/i.test(out.replace('title="my id=3 onclick=z"', "")), out);
  assert.ok(!/<script/i.test(out) && !out.includes("alert(1)"), out);
  assert.ok(!/\sid=/.test(out.replace('title="my id=3 onclick=z"', "")), out);
  assert.ok(!/aria-pressed|aria-expanded/.test(out), out);
  assert.ok(!/javascript:/i.test(out), out);
  assert.ok(out.includes('class="card"') && out.includes('data-id="7"') && out.includes(">Go<"), out);
  assert.ok(out.includes('title="my id=3 onclick=z"'), "attribute values are left alone");
});

test("CAS-2204 AC1: 5 large cards pack to <= 60 KB by dropping cards", () => {
  const card = i => `<div class="card" id="c${i}" onclick="o()"><p>${"x".repeat(20000)}</p></div>`;
  const listFn = n => `<div class="group"><div class="grouphead">Streaming</div><div class="list">${Array.from({ length: n }, (_, i) => card(i)).join("")}</div></div>`;
  const p = E.landingSnapshotPack(`<div class="moodrow"></div>`, listFn, 5);
  assert.ok(p, "packed");
  assert.ok(bytes(p.top) + bytes(p.list) <= 60000, "within the cap");
  const n = (p.list.match(/class="card"/g) || []).length;
  assert.ok(n >= 1 && n < 5, `cards dropped, kept ${n}`);
  assert.ok(!/onclick|\sid=/.test(p.list));
});

test("CAS-2204: small snapshots keep all 5 cards; an over-cap single card gives null", () => {
  const listFn = n => `<div class="list">${Array.from({ length: n }, () => `<div class="card">a</div>`).join("")}</div>`;
  assert.equal((E.landingSnapshotPack("<div></div>", listFn, 5).list.match(/class="card"/g) || []).length, 5);
  assert.equal(E.landingSnapshotPack("<div></div>", () => "y".repeat(70000), 5), null);
});
