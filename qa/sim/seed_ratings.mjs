// CAS-2002: pick the Watched ratings a QA account is seeded with, using the app's OWN taste engine (never Python).
// Request (stdin JSON):  {"count": 10, "skew": true|false}
// Response (stdout JSON): {"rows": [{"movie_id","status"}], "ratings": <n>, "pts": <int|null>}
//   skew true  -> the strongest genre-pair adjustment is 5+ points either way (the Taste card / email line shows)
//   skew false -> the same number of ratings but no adjustment reaches 5 (neither shows)
// The films come from the shipped catalogue: two big genre-pair groups, rated "wow" and "enjoyed", searching the
// split that gives the wanted adjustment, so a catalogue refresh cannot hard-code a fixture into a corner.
// Also importable: `import { pickRatings } from ".../seed_ratings.mjs"` (the browser specs do).
import { loadEngine } from "../../tests/js/engine.mjs";

export function pickRatings(count = 10, skew = true, E = loadEngine()){
  E.CascadePersistence.accountActive = () => true;
  const byPair = {};
  E.MOVIES.filter(m => m.genres && new Set(m.genres).size >= 2).forEach(m => {
    const k = [...new Set(m.genres)].sort().slice(0, 2).join("|");
    (byPair[k] = byPair[k] || []).push(m.tmdb_id);
  });
  const [bigA, bigB] = Object.values(byPair).sort((x, y) => y.length - x.length);
  if(!bigA || !bigB) throw new Error("the catalogue has no two genre-pair groups to rate from");
  const rowsFor = (a, b) => [
    ...bigA.slice(0, a).map(id => ({ movie_id: String(id), status: "wow" })),
    ...bigB.slice(0, b).map(id => ({ movie_id: String(id), status: "enjoyed" }))];
  for(let a = 0; a <= count; a++){
    const rows = rowsFor(a, count - a);
    E.CascadePersistence.applyFilmRows(rows);
    // CAS-2085: the card reads tasteRecs(), which needs the one v2 agent; a blank one makes every learned combo pending.
    E.cascades.length = 0; E.cascades.push({ id: "seed", name: "Taste", v: 2, combo: {}, applied: {}, skipped: {}, appliedSeeded: true, seenAdj: {}, dismissed: [], styles: {} });
    E.invalidateComputeCaches();
    const n = E.rnudgeRatingsCount();
    const adj = n >= 10 ? E.rnudgeBestAdjustment() : null;
    const strong = !!adj && Math.abs(adj.pts) >= 5;
    if(n === count && strong === skew) return { rows, ratings: n, pts: adj ? adj.pts : null };
  }
  throw new Error(`no split of the catalogue gives ${count} ratings with ${skew ? "a 5+ point" : "no 5 point"} adjustment`);
}

async function readStdin(){
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

if((process.argv[1] || "").replace(/\\/g, "/").endsWith("qa/sim/seed_ratings.mjs")){
  const raw = await readStdin();
  const req = raw.trim() ? JSON.parse(raw) : {};
  process.stdout.write(JSON.stringify(pickRatings(req.count || 10, req.skew !== false)));
}
