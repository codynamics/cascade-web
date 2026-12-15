// CAS-2182: preload for the engine suite (node --import ./tests/js/clocks/<tz>-<hhmm>.mjs). setClock(tz, "HH:MM")
// sets the process time zone and moves the clock to that Sydney wall-time on the CURRENT Sydney calendar day
// (time keeps flowing from there, so debounces and timeouts still work). The suite must pass in UTC and in
// Australia/Sydney at 07:30 (the UTC date is still yesterday) and 15:00 (both dates agree) — what the member
// sees must not depend on the machine's own zone. Done in code, not env prefixes, so it runs the same on
// Windows cmd and in CI's bash.
export function setClock(tz, spec, preloadUrl){
  if(globalThis.Date.name === "ShiftedDate") return;   // already applied (the same preload can arrive twice)
  process.env.TZ = tz;
  // Child node processes a test spawns (monitor/catchup_shim.mjs and friends) must see the same clock and zone,
  // or the test file and the code it shells out to would disagree about today.
  if(preloadUrl) process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ""} --import=${preloadUrl}`.trim();
  const m = /^(\d\d):(\d\d)$/.exec(spec);
  if(!m) throw new Error(`clock must be HH:MM, got ${spec}`);
  const RealDate = Date;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new RealDate());
  const g = k => Number(parts.find(p => p.type === k).value);
  const sydNowAsUTC = RealDate.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
  const sydTargetAsUTC = RealDate.UTC(g("year"), g("month") - 1, g("day"), Number(m[1]), Number(m[2]), 0);
  const offset = sydTargetAsUTC - sydNowAsUTC;   // shifting by the same wall-clock delta keeps the Sydney date
  const nowMs = () => RealDate.now() + offset;
  class ShiftedDate extends RealDate {
    constructor(...a){ if(a.length === 0) super(nowMs()); else super(...a); }
    static now(){ return nowMs(); }
  }
  globalThis.Date = ShiftedDate;
}
