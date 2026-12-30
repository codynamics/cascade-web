// CAS-2343: ask the SHIPPED engine (the same one the app runs) which shows each member's own Shows lists would
// list, instead of re-porting showInOneAgentMood's rules into Python (the CAS-825 lesson, again).
//
// One JSON request on stdin, one JSON response on stdout, then exit. Invoked once per monitor run.
//
// Request:  { "shows": [ <show record>, ... ],
//             "users": [ { "userId": "...", "progress": {"tv:1": "watching", ...},
//                          "moods": [ <saved Shows list>, ... ] }, ... ] }
// Response: { "<userId>": ["tv:1", ...] }   // every show listed by at least one of that member's Shows lists
//
// The built-in Releases · Shows feed is not a member's own list and is never sent here (it lists every show).
import { loadEngine } from "../tests/js/engine.mjs";

async function readStdin(){
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function main(){
  const raw = await readStdin();
  const req = raw.trim() ? JSON.parse(raw) : {};
  const shows = req.shows || [];
  const E = loadEngine();
  // The flag's own entry point turns the Shows code paths on; the stub serves it the catalogue the caller sent.
  E.window.fetch = async (u) => String(u).endsWith("shows.json")
    ? { ok: true, json: async () => ({ file: "s.json", hash: "shim" }) }
    : { ok: true, json: async () => shows };
  await E.applyShowsFlag(true);
  const out = {};
  for(const user of (req.users || [])){
    E.showProgress.clear();
    Object.entries(user.progress || {}).forEach(([id, state]) => E.showProgress.set(id, { state, season: null }));
    const ids = new Set();
    for(const mood of (user.moods || [])){
      if(!mood || (mood.medium !== "shows" && mood.medium !== "both")) continue;
      Array.from(E.showsListRows(JSON.parse(JSON.stringify(mood)))).forEach(r => ids.add(r.id));
    }
    out[user.userId] = [...ids];
  }
  process.stdout.write(JSON.stringify(out));
}
main().catch(err => { process.stderr.write(String(err && err.stack || err)); process.exit(1); });
