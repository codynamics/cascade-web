// CAS-2279: "Released" is the cinema date, else a first-seen window date only when it falls in the film's own
// year, else the film's year alone, else no label. Never a first-seen date for an older film.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

test("cinema date is printed as a day", () => {
  const r = E.releasedLabelOf({ year: 2018, cinema_date: "2018-08-02", window_dates: { pvod: "2026-09-17" } });
  assert.equal(r.text, "2 Aug 18");
});
test("same-year first-seen fallback is unchanged", () => {
  const r = E.releasedLabelOf({ year: 2026, cinema_date: null, window_dates: { pvod: "2026-09-17" } });
  assert.equal(r.text, "17 Sep 26");
});
test("older film with a first-seen date shows its year only", () => {
  const r = E.releasedLabelOf({ year: 2016, cinema_date: null, window_dates: { pvod: "2026-09-17" } });
  assert.equal(r.text, "2016");
});
test("no cinema date and no year shows no label", () => {
  assert.equal(E.releasedLabelOf({ cinema_date: null, window_dates: { pvod: "2026-09-17" } }), null);
});
test("card HTML says Released 2016 for an older film", () => {
  const html = E.bandHTML({ tmdb_id: 1, title: "x", year: 2016, status: ["included_streaming"], cinema_date: null,
    window_dates: { included_streaming: "2026-09-17" }, offers: [] }, "");
  assert.match(html, /Released<\/span><b>2016<\/b>/);
});
test("no film in the built catalogue shows a Released year different from its own unless it is the cinema date", () => {
  let n = 0;
  for (const m of E.MOVIES) {
    const r = E.releasedLabelOf(m);
    if (!r || m.cinema_date) continue;
    n++;
    const y = r.text.length === 4 ? r.text : "20" + r.text.slice(-2);
    assert.equal(y, String(m.year), `${m.title}: ${r.text} vs year ${m.year}`);
  }
  assert.ok(E.MOVIES.length > 0);
});
