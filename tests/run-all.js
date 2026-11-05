// Runs every Song Catcher check: `npm test` (all) or `npm run test:unit` (Node checks only).
//   Node checks:    tests/test-security.js, tests/test-detect.js   (no browser needed)
//   Browser checks: tests/test-browser.js   (needs Playwright: npm install && npx playwright install chromium)
// Exits non-zero if any file fails. Browser checks run in headless Chromium with a simulated
// microphone; they are not tests on a real phone.
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');

const unitOnly = process.argv.includes('--unit');
const files = ['test-security.js', 'test-detect.js', ...(unitOnly ? [] : ['test-browser.js'])];
const results = [];
for (const f of files) {
  console.log(`\n=== ${f}`);
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit' });
  results.push([f, r.status === 0]);
}
console.log('\n=== Summary');
for (const [f, ok] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${f}`);
if (unitOnly) console.log('(browser checks skipped: --unit)');
process.exitCode = results.every(([, ok]) => ok) ? 0 : 1;
