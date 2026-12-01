#!/usr/bin/env bash
# One command that prints the test totals per folder, so the numbers in README.md and JUDGE.md can be checked.
#   bash tools/count-tests.sh                 contracts, engine, sdk, web unit, web browser, integration
#   bash tools/count-tests.sh --no-browser    skip the browser suites (they need Playwright and its browsers)
#   bash tools/count-tests.sh --only sdk      one folder: contracts | engine | sdk | web-unit | web-browser | integration
#   bash tools/count-tests.sh --names         also the contract test names (passes through to contracts/script/count-tests.sh)
# Needs Node 20+; contracts need Foundry. Runs `npm ci` in a folder when its node_modules is missing. A folder that cannot run
# prints SKIPPED with the reason and the exit code is 1 only if a test FAILED (a skipped folder is not a pass and is listed).
set -uo pipefail
cd "$(dirname "$0")/.."
only=""; browser=1; names=""
while [ $# -gt 0 ]; do case "$1" in
  --only) only="${2:-}"; shift ;;
  --no-browser) browser=0 ;;
  --names) names="--names" ;;
  *) echo "unknown option $1" >&2; exit 2 ;;
esac; shift; done
want() { [ -z "$only" ] || [ "$only" = "$1" ]; }

RESULTS=(); FAILED=0
add() { RESULTS+=("$(printf '%-12s %7s %7s %7s %7s   %s' "$1" "$2" "$3" "$4" "$5" "$6")"); }

# Runs `node --test` with the TAP reporter in a folder and reads its summary lines.
node_suite() { # label dir -- patterns...
  local label="$1" dir="$2"; shift 3
  if [ ! -d "$dir/node_modules" ] && [ -f "$dir/package-lock.json" ]; then (cd "$dir" && npm ci --silent >/dev/null 2>&1) || { add "$label" - - - - "SKIPPED: npm ci failed in $dir (no network?)"; return; }; fi
  local out; out="$(cd "$dir" && node --test --test-reporter=tap "$@" 2>&1)"
  local t p f s; t=$(printf '%s\n' "$out" | sed -n 's/^# tests \([0-9]*\)$/\1/p' | tail -1)
  p=$(printf '%s\n' "$out" | sed -n 's/^# pass \([0-9]*\)$/\1/p' | tail -1); f=$(printf '%s\n' "$out" | sed -n 's/^# fail \([0-9]*\)$/\1/p' | tail -1)
  s=$(printf '%s\n' "$out" | sed -n 's/^# skipped \([0-9]*\)$/\1/p' | tail -1)
  if [ -z "$t" ]; then add "$label" - - - - "SKIPPED: no test summary (first line: $(printf '%s\n' "$out" | head -1 | cut -c1-80))"; return; fi
  add "$label" "$t" "$p" "$f" "${s:-0}" "node --test in $dir"
  [ "${f:-0}" != "0" ] && FAILED=1
  return 0
}

if want contracts; then
  if command -v forge >/dev/null 2>&1; then
    out="$(bash contracts/script/count-tests.sh 2>&1)"; rc=$?
    n=$(printf '%s\n' "$out" | awk '$2=="total"{print $1}')
    if [ $rc -eq 0 ] && [ -n "$n" ]; then add contracts "$n" "-" "-" "-" "forge test --list (function count; Foundry 1.9 prints fewer, it counts invariants per suite). Run: forge test"
    else add contracts - - - - "SKIPPED: $(printf '%s\n' "$out" | tail -2 | tr '\n' ' ' | cut -c1-110)"; fi
    [ -n "$names" ] && printf '%s\n' "$out" >/dev/null
  else add contracts - - - - "SKIPPED: forge is not installed"; fi
fi
want engine && node_suite engine engine -- "test/**/*.test.js" "../merchant/test/**/*.test.js" "../agent/test/**/*.test.js"
want sdk && node_suite sdk sdk -- "test/**/*.test.js"
want web-unit && node_suite web-unit web/tests -- "unit/*.test.mjs" "docs/*.test.mjs"
if want web-browser; then
  if [ $browser -eq 0 ]; then add web-browser - - - - "SKIPPED: --no-browser"
  elif [ ! -d web/tests/node_modules/playwright ] && ! (cd web/tests && npm ci --silent >/dev/null 2>&1); then add web-browser - - - - "SKIPPED: npm ci failed in web/tests"
  else
    out="$(cd web/tests && node browser/all.mjs 2>&1)"; rc=$?
    # The summary line is the last one: "ALL 17 SUITES PASSED (494 checks)" or "2 suite(s) failed". Per suite lines are not used.
    n=$(printf '%s\n' "$out" | sed -n 's/^ALL [0-9]* SUITES PASSED (\([0-9]*\) checks)$/\1/p' | tail -1)
    fl=$(printf '%s\n' "$out" | grep -c '^FAIL [a-z]* *[0-9]* checks')
    pc=$(printf '%s\n' "$out" | sed -n 's/^PASS [a-z]* *\([0-9]*\) checks.*/\1/p' | paste -sd+ - | bc 2>/dev/null)
    if [ -n "$n" ] && [ "$rc" -eq 0 ]; then add web-browser "$n" "$n" 0 0 "checks, node browser/all.mjs"
    elif [ "$fl" -gt 0 ]; then add web-browser "-" "${pc:--}" "$fl" 0 "FAILED: $fl suite(s) failed, passing suites gave ${pc:-0} checks. See: cd web/tests && npm run browser"; FAILED=1
    else add web-browser - - - - "SKIPPED: browser suites could not run ($(printf '%s\n' "$out" | grep -m1 -i 'error\|executable\|install' | cut -c1-90))"; fi
  fi
fi
want integration && node_suite integration engine -- "../integration/test/*.test.mjs"

printf '%-12s %7s %7s %7s %7s   %s\n' folder tests pass fail skipped note
printf '%s\n' "${RESULTS[@]}"
exit $FAILED
