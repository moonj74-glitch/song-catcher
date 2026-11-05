// Runs every test file and reports one result. `npm test` runs them all; `npm run test:unit` runs only
// the pure Node checks (no browser). Exits nonzero if any file fails.
const { spawnSync } = require('child_process'), path = require('path');
const UNIT = ['test-detect.js', 'test-security.js'], BROWSER = ['test-browser.js'];
const files = process.argv.includes('--unit') ? UNIT : UNIT.concat(BROWSER);
const results = files.map((f) => {
  console.log(`\n===== ${f}`);
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit', timeout: 15 * 60 * 1000 });
  return [f, r.status === 0];
});
console.log('\n' + results.map(([f, ok]) => `  ${ok ? 'pass' : 'FAIL'}  ${f}`).join('\n'));
const failed = results.filter(([, ok]) => !ok).length;
console.log(failed ? `${failed} of ${results.length} test files FAILED` : `All ${results.length} test files passed`);
process.exit(failed ? 1 : 0);
