// Records for real, through the (fake) microphone, for SECS seconds (default 240), then checks the
// saved recording and how much memory the page used. Not part of npm test: it takes as long as the
// recording. The fake microphone plays tests/mary.wav over and over.
//   node tests/probe-long-recording.js
//   SECS=600 node tests/probe-long-recording.js
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), { execSync } = require('child_process');
const ROOT = path.join(__dirname, '..', 'song-catcher');
const PORT = 8772, URL = `http://localhost:${PORT}/`, SECS = +process.env.SECS || 240;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
const MB = (b) => (b / 1048576).toFixed(0) + ' MB';
const rendererRss = () => { try { return execSync('ps -eo rss=,args=').toString().split('\n').filter((l) => /--type=renderer/.test(l)).reduce((a, l) => a + (+l.trim().split(/\s+/)[0] || 0), 0) * 1024; } catch (e) { return 0; } };

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + path.join(__dirname, 'mary.wav'), '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ permissions: ['microphone'] });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL);
  await page.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db);
  const cdp = await context.newCDPSession(page); await cdp.send('Performance.enable');
  let heap = 0, rss = 0;
  const sample = async () => { const m = await cdp.send('Performance.getMetrics'); heap = Math.max(heap, m.metrics.find((x) => x.name === 'JSHeapUsedSize').value); rss = Math.max(rss, rendererRss()); };
  await page.click('#btnRecord');
  const t0 = Date.now();
  while (Date.now() - t0 < SECS * 1000) {
    await new Promise((r) => setTimeout(r, 2000)); await sample();
    if ((Date.now() - t0) % 60000 < 2000) process.stdout.write(`  ${Math.round((Date.now() - t0) / 1000)} s recorded, page process ${MB(rendererRss())}\n`);
  }
  const elapsed = (Date.now() - t0) / 1000;
  await page.click('#btnStop');
  const ts = Date.now();
  await page.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 600000 });
  await sample();
  const r = await page.evaluate(async () => {
    const i = SongCatcher.cur.idea;
    const au = await SCCore.store.get('audio', i.id);
    return { dur: i.duration, notes: i.notes.length, crcOk: SC.crc32(new Uint8Array(au.buf)) === i.audioCrc, bytes: au.buf.byteLength, sessions: (await SCCore.store.all('sessions')).length, chunks: (await SCCore.store.keys('chunks')).length };
  });
  console.log(`Recorded for ${elapsed.toFixed(0)} s; saved recording ${r.dur.toFixed(1)} s (${MB(r.bytes)}), ${r.notes} notes, stored copy ${r.crcOk ? 'matches its check value' : 'DOES NOT match its check value'}; ${r.sessions} unfinished sessions and ${r.chunks} loose pieces left; saving and detecting took ${((Date.now() - ts) / 1000).toFixed(0)} s`);
  console.log(`Peak page memory: JavaScript ${MB(heap)}, page process ${MB(rss)}`);
  console.log(errors.length ? 'Script errors: ' + errors.join(' | ') : 'No script errors');
  const good = r.crcOk && Math.abs(r.dur - elapsed) < 3 && r.sessions === 0 && r.chunks === 0 && !errors.length;
  console.log(good ? 'ALL PASSED' : 'FAILED');
  await browser.close(); server.close();
  process.exit(good ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
