// CAS-1961: welcome / Become a member wording pass; the invite box is a web-only element.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const NOTE = "On the web, Cascade is invite-only: you'll need a promo code. Or join in the Cascade iPhone app.";

test("CAS-1961 item 8/9: invite box shows on the web, never inside the Capacitor shell", () => {
  const w = loadEngine({});
  assert.match(w.membOfferHTML(), /id="membOffer"/);
  assert.ok(w.membOfferHTML().includes(NOTE.replace("'", "&#39;")) || w.membOfferHTML().includes(NOTE));
  const n = loadEngine({});
  n.window.Capacitor = { isNativePlatform: () => true, Plugins: {} };
  assert.ok(!n.membOfferHTML().includes("invite-only"));
  assert.ok(!n.membPriceLineHTML().includes("invite-only"));
});

test("CAS-1961 item 7: the three benefit rows are bold lead then plain follow-on", () => {
  const E = loadEngine({});
  const s = E.OB_MEMB_BENEFITS.map(b => b.short);
  assert.match(s[0], /^<b>Know what to watch\.<\/b> Across <b class="wc">cinemas<\/b>, <b class="wr">rental<\/b> and <b class="ws">streaming<\/b>\.$/);
  assert.equal(s[1], "<b>Organise your streaming services.</b> Get more from what you pay for.");
  assert.equal(s[2], "<b>Tuned to your taste.</b> Your agent learns as you rate.");
});
