"""CAS-2002: seed a QA account's Watched ratings on STAGING, then put them back (like qa.sim.fixture, CAS-1926).

    python -m qa.sim.ratings prepare --state <file> --account a [--count 10] [--neutral]   # record, then seed
    python -m qa.sim.ratings restore --state <file>                                        # put the recorded rows back

`prepare` records the account's existing user_films rows (written BEFORE any change), removes them, and writes the
ratings the app's own engine picks (qa/sim/seed_ratings.mjs): by default a SKEWED set - `--count` Watched ratings
whose strongest genre-pair adjustment is 5+ points, so the Taste card / the email's taste line apply. `--neutral`
seeds the same number with no adjustment of 5. `restore` deletes the seeded rows and writes the recorded ones back.

Safety: staging only (exits before any network call if SUPABASE_URL is production), and QA accounts a-d only
(lee+qa-<k>@...): an account key outside qa.sim.accounts.ACCOUNTS - lee+c1 included - is refused. `prepare` never
overwrites an existing state file (a prior un-restored run's record is the true original).
Environment only: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
"""
import argparse
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from qa.sim import accounts  # noqa: E402

TABLE = "/rest/v1/user_films"
SEED_SCRIPT = os.path.join(accounts.ROOT, "qa", "sim", "seed_ratings.mjs")
NOT_READY = "QA ratings fixture not ready"


def pick_rows(count=10, skew=True):
    """The engine's own pick: {"rows": [{movie_id, status}], "ratings", "pts"}."""
    proc = subprocess.run(["node", SEED_SCRIPT], input=json.dumps({"count": count, "skew": skew}),
                          capture_output=True, text=True)
    if proc.returncode != 0:
        raise SystemExit("%s (engine pick failed: %s)" % (NOT_READY, proc.stderr.strip()[-300:]))
    return json.loads(proc.stdout)


def _check_account(key):
    if key not in accounts.ACCOUNTS:
        raise SystemExit("qa.sim.ratings: REFUSING account %r - QA accounts %s only." % (key, ", ".join(sorted(accounts.ACCOUNTS))))


def _user_id(api, key):
    users = api.find_users()
    email = accounts.email_for(key)
    if email not in users:
        raise SystemExit("%s (account missing: %s)" % (NOT_READY, email))
    return users[email]


def _rows(api, uid):
    return api.call("GET", "%s?user_id=eq.%s&select=user_id,movie_id,status,updated_at" % (TABLE, uid)) or []


def prepare(api, state_path, key, count=10, skew=True, pick=pick_rows):
    _check_account(key)
    uid = _user_id(api, key)
    picked = pick(count, skew)
    if len(picked["rows"]) != count:
        raise SystemExit("%s (the engine picked %d ratings, not %d)" % (NOT_READY, len(picked["rows"]), count))
    if os.path.exists(state_path):
        print("ratings fixture: keeping the existing record at %s (an earlier run was not restored)" % state_path)
    else:
        with open(state_path, "w") as f:   # written BEFORE any change, so a failure part-way is still restorable
            json.dump({"account": key, "user_id": uid, "rows": _rows(api, uid)}, f)
    try:
        api.call("DELETE", "%s?user_id=eq.%s" % (TABLE, uid))
        api.call("POST", TABLE, [dict(r, user_id=uid) for r in picked["rows"]])
        back = _rows(api, uid)
    except SystemExit as e:
        raise SystemExit("%s (%s)" % (NOT_READY, e.code))
    if sorted((r["movie_id"], r["status"]) for r in back) != sorted((r["movie_id"], r["status"]) for r in picked["rows"]):
        raise SystemExit("%s (account %s did not read back its seeded ratings)" % (NOT_READY, key))
    print("ratings fixture: account %s seeded with %d %s ratings (adjustment %s points)" % (
        key, count, "skewed" if skew else "neutral", picked.get("pts")))
    return 0


def restore(api, state_path):
    if not os.path.exists(state_path):
        print("ratings fixture: no record at %s - nothing to restore" % state_path)
        return 0
    with open(state_path) as f:
        prior = json.load(f)
    _check_account(prior["account"])
    uid = prior["user_id"]
    api.call("DELETE", "%s?user_id=eq.%s" % (TABLE, uid))
    if prior["rows"]:
        api.call("POST", TABLE, prior["rows"])
    print("ratings fixture: restored %d row(s) for account %s" % (len(prior["rows"]), prior["account"]))
    os.remove(state_path)
    return 0


def main(argv=None, env=None):
    env = os.environ if env is None else env
    p = argparse.ArgumentParser(prog="python -m qa.sim.ratings")
    p.add_argument("command", choices=["prepare", "restore"])
    p.add_argument("--state", required=True)
    p.add_argument("--account", default="a")
    p.add_argument("--count", type=int, default=10)
    p.add_argument("--neutral", action="store_true", help="seed ratings with no 5-point adjustment (default: skewed)")
    args = p.parse_args(sys.argv[1:] if argv is None else argv)
    url = env.get("SUPABASE_URL", "")
    accounts.guard(url)   # before any network call or write
    key = env.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not key:
        raise SystemExit("qa.sim.ratings: SUPABASE_SERVICE_ROLE_KEY is not set (environment only).")
    api = accounts.Api(url, key, env.get("SUPABASE_ANON_KEY", ""))
    if args.command == "prepare":
        return prepare(api, args.state, args.account, args.count, not args.neutral)
    return restore(api, args.state)


if __name__ == "__main__":
    sys.exit(main())
