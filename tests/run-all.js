// Runs Song Catcher's tests one after another and stops at the first failure.
//   node tests/run-all.js --unit   the pure Node checks (no browser): test-*.js
//   node tests/run-all.js          those, then the browser checks in Chromium: browser-*.js
// (npm run test:unit / npm test do the same.)
const { spawnSync } = require('child_process'), fs = require('fs'), path = require('path');
const dir = __dirname, unitOnly = process.argv.includes('--unit');
const pick = (prefix) => fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith('.js')).sort();
const suites = [...pick('test-'), ...(unitOnly ? [] : pick('browser-'))];
let failed = 0;
for (const f of suites) {
  console.log(`\n=== ${f} ===`);
  const t0 = Date.now(), r = spawnSync(process.execPath, [path.join(dir, f)], { stdio: 'inherit' });
  const ok = r.status === 0;
  console.log(`=== ${f}: ${ok ? 'passed' : 'FAILED (exit ' + r.status + ')'} in ${((Date.now() - t0) / 1000).toFixed(1)} s ===`);
  if (!ok) { failed++; break; }
}
console.log(failed ? `\n${failed} suite failed` : `\nAll ${suites.length} suites passed`);
process.exit(failed ? 1 : 0);
