// Runs Song Catcher's checks. `npm run test:unit` runs the Node checks (no browser);
// `npm test` also runs the browser checks (needs Playwright's Chromium: npx playwright install chromium).
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');

const unitOnly = process.argv.includes('--unit');
const suites = [
  ['Security and backups', 'test-security.js'],
  ['Guitar tab', 'test-tab.js'],
  ['Melody detection', 'test-detect.js'],
];
if (!unitOnly) suites.push(['Browser: record, edit, play, export, back up, restore', 'test-browser.js']);

let failed = 0;
for (const [label, file] of suites) {
  console.log('\n== ' + label + ' (' + file + ')');
  const r = spawnSync(process.execPath, [path.join(__dirname, file)], { stdio: 'inherit' });
  if (r.status !== 0) { failed++; console.log('FAILED: ' + label); }
}
console.log('\n' + (failed ? failed + ' of ' + suites.length + ' suites FAILED' : 'All ' + suites.length + ' suites passed' + (unitOnly ? ' (unit only; run npm test for the browser checks)' : '')));
process.exit(failed ? 1 : 0);
