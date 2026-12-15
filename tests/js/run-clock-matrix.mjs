// CAS-2182: re-runs the exact test:engine file list (read from package.json, so there is one list) under the
// remaining time zone / clock combinations. `npm run test:engine` runs UTC@07:30 first (that run carries CI's
// junit reporter); this runs UTC@15:00, Sydney@07:30 and Sydney@15:00 one after another (in parallel the suite's own
// timeouts flake under CPU load) and fails if any fails.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const cmd = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts["test:engine"];
const files = cmd.match(/tests\/[\w.\-\/]+\.mjs/g).filter(f => !f.includes("/clocks/") && !f.includes("run-clock-matrix"));
const combos = ["utc-1500", "sydney-0730", "sydney-1500"];

const runOne = name => new Promise(resolve => {
  const chunks = [];
  const child = spawn(process.execPath, ["--import", `./tests/js/clocks/${name}.mjs`, "--test", ...files], { cwd: ROOT });
  child.stdout.on("data", d => chunks.push(d));
  child.stderr.on("data", d => chunks.push(d));
  child.on("close", code => resolve({ name, code, out: Buffer.concat(chunks).toString() }));
});
const results = [];
for(const name of combos) results.push(await runOne(name));
let failed = false;
for(const r of results){
  const summary = (/ℹ tests \d+[\s\S]*?ℹ fail \d+/.exec(r.out) || [""])[0].replace(/\n/g, " ");
  console.log(`[${r.name}] exit ${r.code} ${summary}`);
  if(r.code !== 0){ failed = true; console.log(r.out.split("\n").filter(l => /^\s*✖|not ok|Error/.test(l)).slice(0, 40).join("\n")); }
}
process.exit(failed ? 1 : 0);
