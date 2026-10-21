#!/usr/bin/env bash
# Runs every Song Catcher test; exits non-zero if any test fails or crashes.
# Browser tests need Playwright with Chromium (npm install && npx playwright install chromium, unless a Chromium is already set up).
set -u -o pipefail
cd "$(dirname "$0")/.."
fail=0
echo "== unit tests"
for t in test-detect test-merge test-legacy test-voice test-singing test-songs test-tuner; do
  echo "-- $t"
  node "tests/$t.js" | tail -1 || fail=1
done
echo "== browser tests (local server on port 8765; e2e-v5, e2e-v6, e2e-v7, e2e-phone-layout and e2e-final-pass also run their own on 8767, 8768, 8770, 8773 and 8774)"
SERVER=""
if ! curl -s -o /dev/null http://localhost:8765/; then
  ( cd song-catcher && exec python3 -m http.server 8765 >/dev/null 2>&1 ) &
  SERVER=$!
  trap 'kill $SERVER 2>/dev/null' EXIT
  sleep 1
fi
for t in e2e e2e-v2 e2e-v3 e2e-v4 e2e-v5 e2e-v6 e2e-v7 e2e-phone-layout e2e-final-pass; do
  echo "-- $t"
  # on a crash, also show what it was waiting for and where (the test file's line)
  node "tests/$t.js" 2>&1 | grep -E "^FAIL|ALL PASSED|FAILED|Error|exceeded|at .*tests/e2e" || fail=1
done
echo "-- file-test"
node tests/file-test.js || fail=1
echo
if [ $fail -eq 0 ]; then echo "EVERYTHING PASSED"; else echo "SOME TESTS FAILED"; fi
exit $fail
