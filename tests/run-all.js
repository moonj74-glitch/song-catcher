// Runs Song Catcher's checks.
//   npm run test:unit   (node tests/run-all.js --unit)  Node checks only: detection, guitar tab, security
//   npm test            (node tests/run-all.js)         the Node checks, then the browser checks in Chromium
// Each check file runs in its own Node process; the run fails if any of them fails or cannot run.
const { spawnSync } = require('child_process');
const path = require('path');
const unitOnly = process.argv.includes('--unit');
const files = ['test-detect.js', 'test-security.js'].concat(unitOnly ? [] : ['test-browser.js']);
const results = [];
for (const f of files) {
  console.log(`\n=== ${f} ===`);
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit' });
  const status = r.status === 0 ? 'passed' : r.status === 2 ? 'NOT RUN' : 'FAILED';
  results.push({ f, status, secs: ((Date.now() - t0) / 1000).toFixed(1) });
}
console.log('\n=== summary ===');
for (const r of results) console.log(`${r.status.padEnd(8)} ${r.f} (${r.secs} s)`);
if (unitOnly) console.log('Browser checks were not part of this run (use npm test).');
const bad = results.filter((r) => r.status !== 'passed');
if (bad.length) { console.log(`${bad.length} of ${results.length} check files did not pass.`); process.exitCode = 1; } else console.log(`All ${results.length} check files passed.`);
