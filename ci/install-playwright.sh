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
PW_TIMEOUT="${PW_INSTALL_TIMEOUT:-10m}"
PW_ATTEMPTS="${PW_INSTALL_ATTEMPTS:-3}"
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

for attempt in $(seq 1 "$PW_ATTEMPTS"); do
  if timeout "$PW_TIMEOUT" bash -c "$PW_CMD"; then exit 0; fi
  echo "playwright install attempt $attempt failed or timed out"
  if [ "$attempt" -lt "$PW_ATTEMPTS" ]; then
    clean
    sleep "$PW_SLEEP"
  fi
done
exit 1
