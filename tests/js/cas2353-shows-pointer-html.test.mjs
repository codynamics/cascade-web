// CAS-2353: if shows.json comes back as the SPA fallback HTML, loadShows resolves quietly (one warning) and shows stay off.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

test("CAS-2353: HTML body for shows.json resolves without throwing and leaves SHOWS_ENABLED false", async () => {
  const E = loadEngine();
  const urls = [], warns = [];
  E.window.fetch = async (u) => { urls.push(String(u)); return { ok: true, json: async () => { throw new SyntaxError("Unexpected token <"); } }; };
  E.window.console.warn = (...a) => warns.push(a.join(" "));
  await E.applyShowsFlag(true);
  assert.equal(E.SHOWS_ENABLED, false);
  assert.equal(E.SHOWS.length, 0);
  assert.equal(urls.length, 1, "one request, no retry loop");
  assert.equal(warns.length, 1, "one console warning");
});
