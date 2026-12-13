// CAS-2100: onboarding creates Cinema releases at Best 80, How far back 3 years; the repair path keeps the builtin.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

test("onboarding (picks) creates Cinema releases at Best 80 / 3 years", () => {
  const r = E.oneAgentStarterMoods({ picks:{ Drama:"inc" } }, []).find(m => m.id === "releases");
  assert.equal(r.show, "80");
  assert.equal(r.years, 3);
});

test("repair path (no picks) keeps Cinema releases at Best 40", () => {
  const r = E.oneAgentStarterMoods({}, []).find(m => m.id === "releases");
  assert.equal(r.show, "40");
});
