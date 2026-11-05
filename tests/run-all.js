// Runs Song Catcher's tests. `npm test` runs everything; `npm run test:unit` runs only the
// Node checks (no browser). Exits non-zero if anything fails. Browser tests need Playwright
// (npm install); if it is missing they are reported as SKIPPED, never as passed.
const { spawnSync } = require('child_process');
const path = require('path');
const unitOnly = process.argv.includes('--unit');
const suites = ['test-security.js', 'test-guitar.js', 'test-detect.js'].concat(unitOnly ? [] : ['test-browser.js']);
let failed = 0, skipped = 0;
for (const s of suites) {
  console.log('\n=== ' + s + ' ===');
  const r = spawnSync(process.execPath, [path.join(__dirname, s)], { stdio: 'inherit' });
  if (r.status === 2 && s === 'test-browser.js') skipped++;
  else if (r.status !== 0) { failed++; console.log('FAILED  ' + s + ' (exit ' + r.status + ')'); }
}
console.log('\n' + (suites.length - failed - skipped) + ' of ' + suites.length + ' suites passed' + (skipped ? ', ' + skipped + ' skipped' : '') + (failed ? ', ' + failed + ' FAILED' : '') + '.');
process.exit(failed ? 1 : 0);
