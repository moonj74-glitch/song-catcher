#!/usr/bin/env node
// The documented test entry point (package.json: "test" and "test:unit").
//   node tests/run-all.js --unit   pure Node checks only: no browser, no network, no personal files
//   node tests/run-all.js          the unit checks, then the browser checks (needs `npm install` and a Playwright Chromium)
// Each file is run in its own process; the run fails if any file fails, and says which. Exit code 0 only if every file passed.
const { spawnSync } = require('child_process'), path = require('path');
const unit = ['test-security.js', 'test-tab.js'], browser = ['test-browser.js'];
const files = process.argv.includes('--unit') ? unit : unit.concat(browser);
const results = [];
for (const f of files) {
  console.log('\n=== ' + f + ' ===');
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit', env: Object.assign({}, process.env) });
  results.push([f, r.status === 0, r.status]);
}
console.log('\n=== Summary ===');
for (const [f, ok, code] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + f + (ok ? '' : ' (exit ' + code + (code === 2 ? ': a prerequisite is missing' : '') + ')'));
process.exit(results.every((r) => r[1]) ? 0 : 1);
