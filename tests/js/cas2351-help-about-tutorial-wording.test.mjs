// CAS-2351: Help articles, About and the tutorial (tour steps, tour menu, banners) say movie(s), never film(s);
// the About page's first descriptive sentence is keyed (T("about_lead")) and says "movies and shows" only with the flag on.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const RE = /\bfilms?\b/i;
function strings(v, out = [], seen = new Set()) {
  if (typeof v === "string") out.push(v);
  else if (v && typeof v === "object" && !seen.has(v)) { seen.add(v); for (const k of Object.keys(v)) { let x; try { x = v[k]; } catch (e) { continue; } strings(x, out, seen); } }
  return out;
}
function renderAboutHTML(E) {
  const el = { innerHTML: "", style: {}, classList: { add() {}, remove() {}, contains() { return false; } }, set onclick(v) {}, set textContent(v) {} };
  E.window.document.getElementById = () => el;
  E.renderAbout();
  return el.innerHTML;
}
const text = h => String(h).replace(/<[^>]*>/g, " ");

test("CAS-2351 AC1: Help, tour steps, tour menu and banners contain no film/films", () => {
  const E = loadEngine();
  const offenders = [];
  for (const a of E.HELP_ARTICLES) for (const s of [a.title, a.summary, a.body]) if (RE.test(s)) offenders.push(`help:${a.slug}: ${s.match(RE)[0]}`);
  for (const [name, steps] of Object.entries({ TOUR_STEPS: E.TOUR_STEPS })) steps.forEach((st, i) => { if (RE.test(text(st.text))) offenders.push(`${name}[${i}]`); });
  for (const [k, steps] of Object.entries(E.TOURS)) (Array.isArray(steps) ? steps : steps.steps || []).forEach((st, i) => {
    let h = ""; try { h = st.html; } catch (e) {}
    if (RE.test(text(h)) || RE.test(text(st.text || ""))) offenders.push(`TOURS.${k}[${i}]`);
  });
  E.TUTORIAL_ROWS.forEach(r => { if (RE.test(r.name + " " + r.sub)) offenders.push("row:" + r.key); });
  Object.entries(E.TUT_BANNERS).forEach(([k, b]) => { if (RE.test((b.title || "") + " " + (b.sub || ""))) offenders.push("banner:" + k); });
  assert.deepEqual(offenders, []);
});

test("CAS-2351 AC1b: the rendered About page has no film/films", () => {
  const E = loadEngine();
  const html = renderAboutHTML(E);
  assert.ok(html.includes("aboutLead"), "About renders its lead sentence");
  assert.equal(RE.test(text(html)), false);
});

test("CAS-2351 AC2: About's first descriptive sentence says 'movies and shows' only with the flag on", () => {
  const E = loadEngine();
  const lead = () => { return text(renderAboutHTML(E)).replace(/\s+/g, " ").split("Contact")[0]; };
  E.setShowsEnabledDirect(true);
  assert.match(lead(), /movies and shows/);
  E.setShowsEnabledDirect(false);
  assert.doesNotMatch(lead(), /movies and shows/);
  assert.match(lead(), /movies/);
});
