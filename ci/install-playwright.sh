#!/usr/bin/env bash
# CAS-2181: install the Playwright browser with a bounded, retried loop that can actually retry.
# `timeout` kills npx but not the apt-get it started, so that apt-get kept /var/lib/dpkg/lock-frontend and
# attempts 2 and 3 failed in seconds ("Could not get lock"). Before every retry we stop the leftover
# apt/dpkg, wait for the lock to be released, run `dpkg --configure -a`, then try again.
#
# Overridable for the unit test (tests/test_cas2181_install_retry.py):
#   PW_INSTALL_CMD, PW_INSTALL_TIMEOUT, PW_INSTALL_ATTEMPTS, PW_RETRY_SLEEP, PW_CLEAN_CMD
set -u

PW_CMD="${PW_INSTALL_CMD:-npx playwright install --with-deps webkit}"
# CAS-2430: run 52901174127 spent 10 min per attempt (30 min total) on a ~200 MB apt download that trickled with no
# output; Acquire timeouts never fired. Shorter attempts + more of them: finished .debs persist in the apt cache dir between
# attempts, so each retry resumes instead of restarting, and a stuck mirror is abandoned after 4 min.
PW_TIMEOUT="${PW_INSTALL_TIMEOUT:-4m}"
PW_ATTEMPTS="${PW_INSTALL_ATTEMPTS:-6}"
PW_SLEEP="${PW_RETRY_SLEEP:-20}"

free_apt_lock() {
  local p i
  for p in apt-get apt dpkg; do sudo pkill -TERM -x "$p" 2>/dev/null || true; done
  sleep 3
  for p in apt-get apt dpkg; do sudo pkill -KILL -x "$p" 2>/dev/null || true; done
  local locks="/var/lib/dpkg/lock-frontend /var/lib/dpkg/lock /var/lib/apt/lists/lock /var/cache/apt/archives/lock"
  for i in $(seq 1 30); do
    if ! command -v fuser >/dev/null 2>&1 || ! sudo fuser $locks >/dev/null 2>&1; then break; fi
    sleep 2
  done
  sudo dpkg --configure -a || true
}

clean() {
  if [ -n "${PW_CLEAN_CMD:-}" ]; then bash -c "$PW_CLEAN_CMD" || true; else free_apt_lock; fi
}

# CAS-2231: WebKit's OS libraries come from the Ubuntu archive. A third-party apt source (e.g. packages.microsoft.com
# answering 403) makes `apt-get update` exit non-zero inside playwright's install-deps and fails the whole install.
# Before each attempt, run apt-get update ourselves; any source that fails and is NOT an ubuntu.com host is
# disabled so the install can proceed. A failing Ubuntu source is left alone, so the install still fails (and retries).
PW_APT_UPDATE="${PW_APT_UPDATE_CMD:-sudo apt-get update}"

disable_host() {
  if [ -n "${PW_DISABLE_CMD:-}" ]; then bash -c "$PW_DISABLE_CMD" _ "$1" || true; return; fi
  local f
  for f in /etc/apt/sources.list /etc/apt/sources.list.d/*; do
    [ -f "$f" ] && grep -q "$1" "$f" 2>/dev/null && sudo mv "$f" "$f.disabled" 2>/dev/null || true
  done
}

skip_unreachable_third_party() {
  local out host
  out="$(timeout 5m bash -c "$PW_APT_UPDATE" 2>&1 || true)"
  for host in $(printf '%s\n' "$out" | sed -nE 's#^(Err:[0-9]+|E: Failed to fetch|W: Failed to fetch) +https?://([^/ :]+).*#\2#p' | sort -u); do
    case "$host" in
      ubuntu.com|*.ubuntu.com) echo "apt source $host (Ubuntu) failed; not skipping it" ;;
      *) echo "third-party apt source $host unreachable; disabling it for this install"; disable_host "$host" ;;
    esac
  done
}

# CAS-2337: bound apt's own network waits so one slow mirror fails an attempt fast (the per-attempt `timeout` above is
# the outer bound), and on a retry move off the Azure mirror to the main Ubuntu archive so the retry uses a fresh mirror.
# PW_APT_TUNE=0 skips this (unit tests, non-apt hosts).
tune_apt() {
  [ "${PW_APT_TUNE:-1}" = "1" ] || return 0
  command -v apt-get >/dev/null 2>&1 || return 0
  printf 'Acquire::Retries "3";\nAcquire::http::Timeout "30";\nAcquire::https::Timeout "30";\n' \
    | sudo tee /etc/apt/apt.conf.d/99-cas2337 >/dev/null || true
  if [ "$1" -gt 1 ]; then
    echo "attempt $1: switching apt mirror azure.archive.ubuntu.com -> archive.ubuntu.com"
    local f
    for f in /etc/apt/sources.list /etc/apt/sources.list.d/*; do
      [ -f "$f" ] && sudo sed -i 's#azure\.archive\.ubuntu\.com#archive.ubuntu.com#g' "$f" || true
    done
  fi
}

for attempt in $(seq 1 "$PW_ATTEMPTS"); do
  tune_apt "$attempt"
  skip_unreachable_third_party
  if timeout "$PW_TIMEOUT" bash -c "$PW_CMD"; then exit 0; fi
  echo "playwright install attempt $attempt failed or timed out"
  if [ "$attempt" -lt "$PW_ATTEMPTS" ]; then
    clean
    sleep "$PW_SLEEP"
  fi
done
echo "browser install failed, no test ran (after $PW_ATTEMPTS attempts)"
exit 1
