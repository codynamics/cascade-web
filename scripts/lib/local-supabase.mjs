// CAS-1110: local Supabase stack management shared by scripts/test-integrity.mjs (CAS-1093) and
// scripts/test-e2e.mjs — factored out so the two suites can share one `supabase start`/`stop` round trip
// when they run back to back in the same CI job (qa.yml's merged e2e+integrity job) instead of each
// paying the full stack-start cost on its own. A standalone `npm run test:e2e` or `npm run test:integrity`
// still starts and stops its own stack exactly as before; withLocalSupabase only skips start/stop when it
// finds a stack already running.
import { spawnSync } from "node:child_process";
import fs from "node:fs";

function run(cmd, args, extraEnv){
  const res = spawnSync(cmd, args, { stdio: "inherit", env: { ...process.env, ...extraEnv } });
  if(res.status !== 0) throw new Error(`${cmd} ${args.join(" ")} exited ${res.status}`);
}

export function isStackRunning(){
  return spawnSync("npx", ["supabase", "status"], { encoding: "utf8" }).status === 0;
}

// CAS-1748: the CLI pulls its images from a public registry that rate-limits shared CI runners
// ("toomanyrequests: Data limit exceeded"). Layers already pulled are kept, so retrying with back-off makes
// progress and usually clears once the limit window rolls. Only a failed start is retried; the suites that
// run afterwards are never retried or skipped here.
const START_ATTEMPTS = Number(process.env.SUPABASE_START_ATTEMPTS || 4);
const START_BACKOFF_SEC = Number(process.env.SUPABASE_START_BACKOFF_SEC || 20);

// The default registry (public.ecr.aws) is the one that refuses the shared runners, and retrying it alone did
// not clear in run 46301762097 (cold cache, 4 attempts over ~4.5 min). The CLI honours
// SUPABASE_INTERNAL_IMAGE_REGISTRY, so try ghcr.io first (what the cached images are named after), then
// docker.io, then the CLI default. An explicit SUPABASE_INTERNAL_IMAGE_REGISTRY in the environment wins.
const REGISTRIES = process.env.SUPABASE_INTERNAL_IMAGE_REGISTRY
  ? [process.env.SUPABASE_INTERNAL_IMAGE_REGISTRY]
  : ["ghcr.io", "docker.io", "public.ecr.aws"];

function startWithRetry(){
  for(let attempt = 1; ; attempt++){
    const registry = REGISTRIES[(attempt - 1) % REGISTRIES.length];
    try{
      console.log(`[local-supabase] attempt ${attempt}: image registry ${registry}`);
      run("npx", ["supabase", "start"], { SUPABASE_INTERNAL_IMAGE_REGISTRY: registry });
      return;
    }catch(err){
      if(attempt >= START_ATTEMPTS) throw err;
      const wait = START_BACKOFF_SEC * attempt;
      console.log(`[local-supabase] supabase start failed (attempt ${attempt}/${START_ATTEMPTS}): ${err.message}; stopping any partial stack and retrying in ${wait}s`);
      spawnSync("npx", ["supabase", "stop", "--no-backup"], { stdio: "inherit" });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait * 1000);
    }
  }
}

const MIGRATIONS_DIR ="supabase/migrations";
const MIGRATIONS_BAK = "supabase/migrations.local-supabase-bak";

// Why migrations/ is hidden before `supabase start`: see scripts/test-integrity.mjs's original header —
// schema.sql (loaded separately, below) is the documented from-empty bootstrap path; migrations/ is the
// by-hand incremental history applied onto an already-live project, and its earliest file assumes objects
// that only exist live, so the CLI's automatic first-boot replay of migrations/ fails on a brand-new stack.
// CAS-1919: the rename must never strand the real migrations folder. restoreMigrations() puts it back when a
// .bak exists (only an empty stub left at MIGRATIONS_DIR is removed; a non-empty folder there is never
// touched, and neither is the .bak, so nothing is ever deleted that holds content). It runs in finally, on
// process exit/SIGINT/SIGTERM, and at the start of every startStack() to recover from a hard kill.
export function restoreMigrations(dir = MIGRATIONS_DIR, bak = MIGRATIONS_BAK){
  if(!fs.existsSync(bak)) return false;
  if(fs.existsSync(dir)){
    if(fs.readdirSync(dir).length > 0){
      console.warn(`[local-supabase] ${bak} exists but ${dir} is not empty; leaving both in place — merge by hand`);
      return false;
    }
    fs.rmdirSync(dir);
  }
  fs.renameSync(bak, dir);
  return true;
}

export function startStack(){
  if(restoreMigrations()) console.log("[local-supabase] restored supabase/migrations from a stale .bak left by an interrupted start");
  console.log("[local-supabase] starting local Supabase stack (npx supabase start)...");
  const onExit = () => { try{ restoreMigrations(); }catch{} };
  const onSignal = sig => { onExit(); process.exit(sig === "SIGINT" ? 130 : 143); };
  const onInt = () => onSignal("SIGINT");
  const onTerm = () => onSignal("SIGTERM");
  fs.renameSync(MIGRATIONS_DIR, MIGRATIONS_BAK);
  process.on("exit", onExit);
  process.on("SIGINT", onInt);
  process.on("SIGTERM", onTerm);
  try{
    fs.mkdirSync(MIGRATIONS_DIR);
    startWithRetry();
  }finally{
    restoreMigrations();
    process.off("exit", onExit);
    process.off("SIGINT", onInt);
    process.off("SIGTERM", onTerm);
  }
}

export function stopStack(){
  console.log("[local-supabase] stopping local Supabase stack...");
  spawnSync("npx", ["supabase", "stop"], { stdio: "inherit" });
}

export function statusEnv(){
  const res = spawnSync("npx", ["supabase", "status", "-o", "env"], { encoding: "utf8" });
  if(res.status !== 0) throw new Error(`supabase status -o env exited ${res.status}:\n${res.stderr}`);
  const map = {};
  for(const line of res.stdout.split(/\r?\n/)){
    const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if(!m) continue;
    let value = m[2].trim();
    if(value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    map[m[1]] = value;
  }
  return map;
}

// Field names are matched by pattern, not one exact name, because the CLI has already renamed these once
// (anon/service_role key -> Publishable/Secret key) between versions.
export function readEnvField(map, candidateNames, label){
  const hit = Object.entries(map).find(([k]) => candidateNames.some(n => n.toLowerCase() === k.toLowerCase()));
  if(!hit){
    throw new Error(`supabase status -o env had no ${label} key (looked for ${candidateNames.join(" / ")}) — got keys: ${Object.keys(map).join(", ")}`);
  }
  if(hit[1].includes("***")){
    throw new Error(`${label} value from supabase status -o env looks masked (${hit[1]}) — expected the unmasked machine-readable form`);
  }
  return hit[1];
}

// psql, not `supabase db query --file`: that command sends the whole file as one prepared statement, which
// Postgres rejects for a multi-statement script — schema.sql is exactly that.
export function loadSchema(dbUrl){
  console.log("[local-supabase] loading supabase/schema.sql into the fresh local database...");
  run("psql", [dbUrl, "-v", "ON_ERROR_STOP=1", "-f", "supabase/schema.sql"]);
  // CAS-1569: web access is an active memberships row (CAS-1565 retired the approved list). Harness only —
  // a trigger on auth.users grants every @integrity.test / @e2e.test account a promo membership on sign-up.
  // Never put this in schema.sql or a migration.
  run("psql", [dbUrl, "-v", "ON_ERROR_STOP=1", "-c", `
    create or replace function public.harness_grant_test_membership() returns trigger
    language plpgsql security definer set search_path = public as $$
    begin
      if new.email ilike '%@integrity.test' or new.email ilike '%@e2e.test' then
        insert into public.memberships (user_id, product_id, status, expires_at, is_trial, source)
        values (new.id, 'promo', 'active', '2099-12-31', false, 'promo')
        on conflict (user_id) do update set status = 'active', expires_at = '2099-12-31', is_trial = false, source = 'promo';
      end if;
      return new;
    end $$;
    drop trigger if exists harness_grant_test_membership on auth.users;
    create trigger harness_grant_test_membership after insert on auth.users
      for each row execute function public.harness_grant_test_membership();`]);
}

/** Runs `fn({ startedFresh })` against a running local Supabase stack: starts one and loads schema.sql
 * first if none is already up, and stops it afterward — unless this call found the stack already running
 * (whoever started it owns stopping it), or CASCADE_SHARE_STACK is set (qa.yml's merged e2e+integrity job
 * sets it for the first consumer only, so it leaves the stack it started running for the second consumer
 * to reuse instead of paying a second `supabase start`/`stop` round trip and a second schema load; the
 * second consumer finds the stack already running and so neither starts, loads nor stops it either — the
 * job's runner is destroyed right after, so nothing is left to clean up). */
export async function withLocalSupabase(fn){
  const startedFresh = !isStackRunning();
  if(startedFresh){
    startStack();
    const dbUrl = readEnvField(statusEnv(), ["DB_URL", "DATABASE_URL"], "database connection");
    loadSchema(dbUrl);
  }
  try{
    return await fn({ startedFresh });
  }finally{
    if(startedFresh && !process.env.CASCADE_SHARE_STACK) stopStack();
  }
}
