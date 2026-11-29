// CAS-1757: the watchdog, run every minute by pg_cron (migration 0019). Finds code_requests rows whose send
// failed, or whose code was not used within 3 minutes, and pushes Lee once per address.
import { alertLee, excludeRegex, groupByEmail, selectAlertable, type AlertEnv, type CodeRequestRow, type FetchFn } from "../_shared/code_watch.ts";

export interface WatchdogDeps {
  fetch: FetchFn;
  alertEnv: AlertEnv;
  excludeEnv?: string;
  loadRecent: (sinceIso: string) => Promise<CodeRequestRow[]>;
  markAlerted: (ids: string[], reason: string, atIso: string) => Promise<void>;
  now?: () => number;
}

export async function runWatchdog(d: WatchdogDeps): Promise<{ checked: number; pushes: number }> {
  const now = d.now ? d.now() : Date.now();
  const rows = await d.loadRecent(new Date(now - 60 * 60 * 1000).toISOString());
  const items = selectAlertable(rows, now, excludeRegex(d.excludeEnv));
  const groups = groupByEmail(items);
  for (const g of groups) {
    await alertLee(d.alertEnv, d.fetch, g.email, g.reason);
    await d.markAlerted(g.ids, g.reason, new Date(now).toISOString());
  }
  return { checked: rows.length, pushes: groups.length };
}
