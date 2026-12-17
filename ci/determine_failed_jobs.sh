#!/usr/bin/env bash
# CAS-2246: the on-failure "Determine failed job(s)" step, moved out of qa.yml so it can be tested under bash -e.
# Reads BUILD_CHECK ENGINE DATA MONITOR LINT SCHEDULER E2E INTEGRITY (job results) and qa-failures/*.txt in the
# current directory; appends FAILURE_BY_JOB, FAILED_JOBS and FAILURE_DETAIL to $GITHUB_ENV.
# A missing detail file must never end the step (ls exits 2 under -e), so every ls is guarded.
set -e
FAILED=""
DETAIL=""
BYJOB=""
# CAS-2242: per-job detail (every failing job, not only the first) so mark_qa_failed.py can read the CAS key
# of each failing test's spec. Format: "job=>detail@@job=>detail". A job with no per-test detail has none.
for name in build-check engine data monitor lint scheduler e2e integrity; do
  case "$name" in
    e2e) F=$(ls qa-failures/e2e-*.txt 2>/dev/null || true) ;;
    engine) F=$(ls qa-failures/engine-*.txt 2>/dev/null || true) ;;
    *) F=$(ls "qa-failures/${name}.txt" 2>/dev/null || true) ;;
  esac
  if [ -n "$F" ]; then BYJOB="${BYJOB:+$BYJOB@@}${name}=>$(cat $F | head -30 | tr '\n' ';')"; fi
done
echo "FAILURE_BY_JOB=$BYJOB" >> "$GITHUB_ENV"
for pair in "build-check:$BUILD_CHECK" "engine:$ENGINE" "data:$DATA" "monitor:$MONITOR" "lint:$LINT" "scheduler:$SCHEDULER" "e2e:$E2E" "integrity:$INTEGRITY"; do
  name="${pair%%:*}"; result="${pair##*:}"
  if [ "$result" = "cancelled" ]; then
    # CAS-2185: the run itself was not cancelled (on-failure's `if` guarantees it), so this job hit its time limit
    FAILED="${FAILED:+$FAILED, }$name (timed out)"
    [ -z "$DETAIL" ] && DETAIL="job $name timed out before it finished (its time limit was reached)"
  elif [ "$result" = "failure" ]; then
    FAILED="${FAILED:+$FAILED, }$name"
    # CAS-1110: the integrity job now also runs the e2e smoke suite (qa.yml's merged job), so its
    # failure detail may be qa-failures/e2e.txt, qa-failures/integrity.txt or both — prefer e2e's
    # since the smoke suite runs first.
    if [ -z "$DETAIL" ] && [ "$name" = "e2e" ] && ls qa-failures/e2e-*.txt >/dev/null 2>&1; then
      # CAS-2210: one detail file per failing shard
      DETAIL=$(cat qa-failures/e2e-*.txt | head -25 | tr '\n' ';')
    elif [ -z "$DETAIL" ] && [ "$name" = "engine" ] && ls qa-failures/engine-*.txt >/dev/null 2>&1; then
      # CAS-2184: one detail file per clock copy; show every failing clock
      DETAIL=$(cat qa-failures/engine-*.txt | head -25 | tr '\n' ';')
    elif [ -z "$DETAIL" ] && [ -f "qa-failures/${name}.txt" ]; then
      DETAIL=$(head -25 "qa-failures/${name}.txt" | tr '\n' ';')
    fi
  fi
done
echo "FAILED_JOBS=${FAILED:-(unknown)}" >> "$GITHUB_ENV"
echo "FAILURE_DETAIL=${DETAIL:-(no failure detail captured)}" >> "$GITHUB_ENV"
