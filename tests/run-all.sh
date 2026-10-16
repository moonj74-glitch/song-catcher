#!/usr/bin/env bash
# Runs every Song Catcher test. Browser tests need Playwright with Chromium
# (npm install && npx playwright install chromium, unless a Chromium is already set up).
set -u
cd "$(dirname "$0")/.."
fail=0
echo "== unit tests"
for t in test-detect test-merge test-legacy test-voice; do node "tests/$t.js" | tail -1 || fail=1; done
echo "== browser tests (local server on port 8765)"
if ! curl -s -o /dev/null http://localhost:8765/; then
  ( cd song-catcher && exec python3 -m http.server 8765 >/dev/null 2>&1 ) &
  SERVER=$!
  sleep 1
else
  SERVER=""
fi
for t in e2e e2e-v2 e2e-v3 e2e-v4; do
  echo "-- $t"
  node "tests/$t.js" 2>&1 | grep -E "^FAIL|ALL PASSED|FAILED|Error" || fail=1
done
node tests/file-test.js
[ -n "$SERVER" ] && kill $SERVER 2>/dev/null
exit $fail
