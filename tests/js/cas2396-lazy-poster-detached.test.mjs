// CAS-2396: lazyPoster on a detached element, then inserted, must set the background within 2 frames even if the
// IntersectionObserver never fires; and no card swap may observe posters while still in a detached template.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const src = readFileSync(new URL("../../app_template.html", import.meta.url), "utf8");
const a = src.indexOf("const posterObserver");
const b = src.indexOf("// CAS-1119: the expanded card's whole");
const block = src.slice(a, b);

test("CAS-2396: detached lazyPoster paints within 2 frames with a never-firing IntersectionObserver", () => {
  let frames = [];
  const listeners = {};
  class IO { observe(){} unobserve(){} }
  const el = { dataset: { lazybg: "https://x/p.jpg" }, style: {}, isConnected: false,
    getBoundingClientRect: () => ({ top: 100, bottom: 400, width: 100, height: 150 }) };
  const box = { querySelectorAll: () => [] };
  const sandbox = { IntersectionObserver: IO, window: { innerHeight: 844, addEventListener(){} },
    document: { addEventListener(){}, documentElement: {}, visibilityState: "visible" },
    requestAnimationFrame: f => frames.push(f) };
  vm.createContext(sandbox);
  vm.runInContext(block + "\nthis.lazyPoster=lazyPoster;", sandbox);
  sandbox.lazyPoster(el);
  const run = () => { const f = frames; frames = []; f.forEach(x => x()); };
  run();                       // frame before insertion: still detached, retries
  el.isConnected = true;       // inserted into the viewport
  run();                       // insertion frame 1: observed
  vm.runInContext("loadVisiblePosters(el)", Object.assign(sandbox, { el })); // CAS-2397: the safety net is per root (callers), not per tile
  run();                       // insertion frame 2: safety net paints
  assert.equal(el.style.backgroundImage, "url(https://x/p.jpg)");
  assert.equal(el.dataset.lazybg, undefined);
});

test("CAS-2396: no observeLazyPosters(t.content) remains", () => {
  assert.ok(!src.includes("observeLazyPosters(t.content)"));
});
