// Runs Song Catcher's tests.
//   npm run test:unit   Node-only checks (tests/test-*.js): no browser, no install needed.
//   npm test            the same, then the browser checks (tests/browser-*.js) in Chromium via
//                       Playwright (npm install; npx playwright install chromium, or set
//                       SONG_CATCHER_CHROMIUM to a Chromium executable).
// Each file runs in its own process; the exit status is 1 if any file fails.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const unitOnly = process.argv.includes('--unit');
const files = fs.readdirSync(__dirname).filter((f) => /^test-.*\.js$/.test(f)).sort();
let browser = unitOnly ? [] : fs.readdirSync(__dirname).filter((f) => /^browser-.*\.js$/.test(f)).sort();
if (browser.length) {
  try { require.resolve('playwright'); } catch (e) {
    console.error('The browser tests need Playwright: run "npm install" first (or "npm run test:unit" for the Node-only tests).');
    process.exit(1);
  }
}
const failed = [];
for (const f of files.concat(browser)) {
  console.log(`\n== ${f}`);
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit' });
  if (r.status !== 0) failed.push(f);
}
const total = files.length + browser.length;
console.log(`\n${total - failed.length} of ${total} test files passed${unitOnly ? ' (Node only; browser tests not run)' : ''}.`);
if (failed.length) { console.log('FAILED: ' + failed.join(', ')); process.exit(1); }
