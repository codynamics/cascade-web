"""CAS-1926: the nightly simulate owns its QA-account fixture state (notify_prefs), on STAGING only.

    python -m qa.sim.fixture prepare --state <file>   # record prior notify_prefs, then set in_app + email_on true
    python -m qa.sim.fixture restore --state <file>   # put every recorded row back (delete a row that did not exist)

Why: another human test on staging switched in_app/email_on off on every codynamics.com.au account, so every
nightly journey / first-days check saw 0 notification rows. The engine was right; the fixture was wrong. No
journey or first-days expectation changes - the run just stops depending on whatever state was left behind.

`prepare` fails with "QA account fixture not ready: notify_prefs" if it cannot set (and read back) the prefs.
`prepare` never overwrites an existing state file (a prior un-restored run's record is the true original).
Environment only: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Exits before any network call if the URL is production.
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from qa.sim import accounts  # noqa: E402

TABLE = "/rest/v1/notify_prefs"
COLS = ("in_app", "email_on", "email_address", "excluded_moments")
NOT_READY = "QA account fixture not ready: notify_prefs"


def _row(api, uid):
    rows = api.call("GET", "%s?user_id=eq.%s&select=user_id,in_app,email_on,email_address,excluded_moments" % (TABLE, uid))
    return rows[0] if rows else None


def prepare(api, state_path):
    users = api.find_users()
    missing = [accounts.email_for(k) for k in sorted(accounts.ACCOUNTS) if accounts.email_for(k) not in users]
    if missing:
        raise SystemExit("%s (account missing: %s)" % (NOT_READY, ", ".join(missing)))
    ids = {k: users[accounts.email_for(k)] for k in sorted(accounts.ACCOUNTS)}
    try:
        if os.path.exists(state_path):
            with open(state_path) as f:
                prior = json.load(f)
            print("fixture: keeping the existing record at %s (an earlier run was not restored)" % state_path)
        else:
            prior = {uid: _row(api, uid) for uid in ids.values()}
            with open(state_path, "w") as f:   # written BEFORE any change, so a failure part-way is still restorable
                json.dump(prior, f)
        for key, uid in ids.items():
            before = prior.get(uid)
            if before is None:
                api.call("POST", TABLE, {"user_id": uid, "in_app": True, "email_on": True,
                                         "email_address": accounts.email_for(key)})
            else:
                api.call("PATCH", "%s?user_id=eq.%s" % (TABLE, uid), {"in_app": True, "email_on": True})
            now = _row(api, uid)
            print("fixture: account %s notify_prefs was %s -> in_app=%s email_on=%s" % (
                key, json.dumps(before) if before else "(no row)", now and now["in_app"], now and now["email_on"]))
            if not now or now["in_app"] is not True or now["email_on"] is not True:
                raise SystemExit("%s (account %s did not read back as in_app and email on)" % (NOT_READY, key))
    except SystemExit as e:
        if isinstance(e.code, str) and e.code.startswith(NOT_READY):
            raise
        raise SystemExit("%s (%s)" % (NOT_READY, e.code))
    return 0


# CAS-2316: other staging test accounts a human test silenced on 4 Dec. `repair` turns them back on (idempotent,
# staging only - main() runs accounts.guard first). lee+c27 had no row before 4 Dec, so its row is deleted.
REPAIR_ON = ["lee+qa-hand-2511a", "lee+qaloop-20261130-1", "lee+qaloop-20261202-1",
             "lee+s1", "lee+s2", "lee+s3", "lee+s5", "lee+s6", "lee+s10"]
REPAIR_DELETE = ["lee+c27"]


def _lookup(api, emails):
    wanted = {"%s@%s" % (e, accounts.DOMAIN) for e in emails}
    found, page = {}, 1
    while True:
        users = (api.call("GET", "/auth/v1/admin/users?page=%d&per_page=200" % page) or {}).get("users", [])
        for u in users:
            if (u.get("email") or "").lower() in wanted:
                found[u["email"].lower()] = u["id"]
        if len(users) < 200:
            return found
        page += 1


def repair(api):
    users = _lookup(api, REPAIR_ON + REPAIR_DELETE)
    for local in REPAIR_ON:
        email = "%s@%s" % (local, accounts.DOMAIN)
        uid = users.get(email)
        if not uid:
            print("fixture: repair: %s not found - skipped" % email)
            continue
        row = _row(api, uid)
        if row is None:
            api.call("POST", TABLE, {"user_id": uid, "in_app": True, "email_on": True, "email_address": email})
        elif row["in_app"] is not True or row["email_on"] is not True:
            api.call("PATCH", "%s?user_id=eq.%s" % (TABLE, uid), {"in_app": True, "email_on": True})
        else:
            continue
        print("fixture: repair: %s alerts turned on" % email)
    for local in REPAIR_DELETE:
        uid = users.get("%s@%s" % (local, accounts.DOMAIN))
        if uid and _row(api, uid) is not None:
            api.call("DELETE", "%s?user_id=eq.%s" % (TABLE, uid))
            print("fixture: repair: %s notify_prefs row deleted" % local)
    return 0


def restore(api, state_path):
    if not os.path.exists(state_path):
        print("fixture: no record at %s - nothing to restore" % state_path)
        return 0
    with open(state_path) as f:
        prior = json.load(f)
    failed = []
    for uid, before in prior.items():
        try:
            if before is not None and before.get("in_app") is False and before.get("email_on") is False:
                # CAS-2316: a recorded both-off value is damage left by an earlier test, never a state to restore.
                print("fixture: %s was recorded silenced (both off) - left on, not restored" % uid)
                continue
            if before is None:
                api.call("DELETE", "%s?user_id=eq.%s" % (TABLE, uid))
            else:
                api.call("PATCH", "%s?user_id=eq.%s" % (TABLE, uid), {c: before.get(c) for c in COLS})
            print("fixture: restored %s -> %s" % (uid, json.dumps(before) if before else "(no row)"))
        except SystemExit as e:
            failed.append("%s: %s" % (uid, e.code))
    if failed:
        raise SystemExit("qa.sim.fixture: could not restore notify_prefs:\n" + "\n".join(failed))
    os.remove(state_path)
    return 0


def main(argv=None, env=None):
    env = os.environ if env is None else env
    p = argparse.ArgumentParser(prog="python -m qa.sim.fixture")
    p.add_argument("command", choices=["prepare", "restore"])   # prepare also runs the CAS-2316 repair
    p.add_argument("--state", required=True)
    args = p.parse_args(sys.argv[1:] if argv is None else argv)
    url = env.get("SUPABASE_URL", "")
    accounts.guard(url)   # before any network call or write
    key = env.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not key:
        raise SystemExit("qa.sim.fixture: SUPABASE_SERVICE_ROLE_KEY is not set (environment only).")
    api = accounts.Api(url, key, env.get("SUPABASE_ANON_KEY", ""))
    if args.command == "prepare":
        repair(api)
        return prepare(api, args.state)
    return restore(api, args.state)


if __name__ == "__main__":
    sys.exit(main())
