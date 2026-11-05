// Runs every tests/test-*.js file. --unit skips the browser test.
const { spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');
const unit = process.argv.includes('--unit');
const files = fs.readdirSync(__dirname).filter((f) => /^test-.*\.js$/.test(f) && !(unit && f === 'test-browser.js')).sort();
let failed = 0;
for (const f of files) {
  console.log(`\n== ${f}`);
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit' });
  if (r.status !== 0) { failed++; console.log(`FAILED: ${f}`); }
}
console.log(`\n${files.length - failed} of ${files.length} test files passed${unit ? ' (unit only)' : ''}.`);
process.exit(failed ? 1 : 0);
