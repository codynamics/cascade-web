// CAS-1528: new accounts' starter lists follow the first-run question order (service, actor/director, Partner, Family).
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

test("starter moods order (CAS-1773): releases, me, date, family, topsvc, fav-person", () => {
  const list = E.oneAgentStarterMoods({ partner:true, kids:true, topSvc:"nfx", person:"Christopher Nolan" }, ["M"]);
  assert.equal(list.map(m => m.id).join(","), ["releases", "me", "date", "family", "topsvc", "fav-person"].join(","));
});
