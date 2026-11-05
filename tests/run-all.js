// Runs Song Catcher's tests: `npm run test:unit` (Node only) or `npm test` (also the browser test).
// Each test file runs in its own Node process. A file that fails prints all its output; the run
// ends with a non-zero exit code if anything failed or could not run.
const { spawnSync } = require('child_process');
const path = require('path');

const unitOnly = process.argv.includes('--unit');
const UNIT = ['test-security', 'test-detect', 'test-merge', 'test-legacy', 'test-voice', 'test-tab'];
const BROWSER = ['test-browser'];
const files = unitOnly ? UNIT : UNIT.concat(BROWSER);

let failed = 0;
const t0 = Date.now();
for (const name of files) {
  const t = Date.now();
  const r = spawnSync(process.execPath, [path.join(__dirname, name + '.js')], { encoding: 'utf8', cwd: path.join(__dirname, '..'), maxBuffer: 64 * 1024 * 1024 });
  const out = (r.stdout || '') + (r.stderr || '');
  const lines = out.trim().split('\n');
  const secs = ((Date.now() - t) / 1000).toFixed(1);
  if (r.status === 0) {
    console.log(`ok    ${name.padEnd(14)} ${lines[lines.length - 1].trim()}  (${secs} s)`);
  } else if (r.status === 2 && BROWSER.includes(name)) {
    failed++;
    console.log(`NOT RUN  ${name}: ${lines[lines.length - 1].trim()}`);
  } else {
    failed++;
    console.log(`FAIL  ${name} (exit ${r.status === null ? r.signal : r.status}, ${secs} s)\n${out}`);
  }
}
console.log(`\n${files.length - failed} of ${files.length} test files passed in ${((Date.now() - t0) / 1000).toFixed(0)} s` +
  (unitOnly ? ' (Node tests only; `npm test` also runs the browser test)' : ''));
process.exit(failed ? 1 : 0);
