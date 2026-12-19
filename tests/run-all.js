// Cross-platform entry point; no Bash, curl, Python or global PATH changes required.
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { spawn } = require('child_process');
const root = path.resolve(__dirname, '..'), app = path.join(root, 'song-catcher');
const units = ['test-detect', 'test-merge', 'test-legacy', 'test-voice', 'test-singing', 'test-songs', 'test-tuner', 'test-security', 'test-runs', 'test-range', 'test-split', 'test-suite'];
const browsers = ['e2e', 'e2e-v2', 'e2e-v3', 'e2e-v4', 'e2e-v5', 'e2e-v6', 'e2e-v7', 'e2e-v8', 'e2e-phone-layout', 'e2e-final-pass', 'e2e-release-workflow', 'e2e-guitar-tab', 'e2e-chords', 'e2e-shapes', 'e2e-practice', 'e2e-look', 'e2e-join', 'e2e-touch', 'e2e-consecutive', 'e2e-melody-views', 'e2e-songwriter', 'e2e-runs', 'e2e-integration', 'e2e-range', 'e2e-fullsong', 'e2e-suite', 'file-test'];
const out = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'song-catcher-tests-'));
let failed = 0, checks = 0;
async function run(name) {
  const shots = path.join(out, name); fs.mkdirSync(shots, { recursive: true });
  let output = '';
  const code = await new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(__dirname, name + '.js')], { cwd: root, env: { ...process.env, SHOTS: shots }, windowsHide: true });
    child.stdout.on('data', x => { output += x; }); child.stderr.on('data', x => { output += x; });
    child.on('error', e => { output += String(e); resolve(2); }); child.on('close', resolve);
  });
  const n = (output.match(/^PASS\s/gm) || []).length + (name === 'file-test' && /ALL PASSED/.test(output) ? 1 : 0);
  checks += n;
  // Temp cleanup can delete the log folder mid-run; recreate it, and never let a lost log abort the run.
  try { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, 'test.log'), output); }
  catch (e) { console.error(name + ': could not save log (' + e.code + ')'); }
  if (code !== 0 || !/ALL PASSED/.test(output)) { failed++; console.error(name + ' FAILED\n' + output); }
  else console.log(name + ': ' + n + ' checks passed');
}
const server = http.createServer((q, r) => {
  let pathname; try { pathname = decodeURIComponent(q.url.split('?')[0]); } catch { r.writeHead(400); r.end(); return; }
  const f = path.resolve(app, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!f.startsWith(app + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
  r.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream'); r.setHeader('Cache-Control', 'no-cache'); fs.createReadStream(f).pipe(r);
});
(async () => {
  const pick = process.argv.slice(2).filter((a) => !a.startsWith('--')); // suite names given: run just those
  for (const name of units) if (pick.length ? pick.includes(name) : !process.argv.includes('--browser')) await run(name);
  if (!process.argv.includes('--unit')) {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(8765, '127.0.0.1', resolve); });
    for (const name of browsers) if (!pick.length || pick.includes(name)) await run(name);
  }
  server.close(); console.log(`${checks} checks passed; ${failed} suites failed. Logs: ${out}`);
  console.log(failed ? 'SOME TESTS FAILED' : 'EVERYTHING PASSED'); process.exit(failed ? 1 : 0);
})().catch(e => { server.close(); console.error(e); process.exit(2); });
