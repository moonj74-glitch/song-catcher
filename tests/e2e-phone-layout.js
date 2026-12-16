// Song Catcher final pass: every screen fits a phone (no sideways scrolling, the menu on one row)
// from a 320-point screen to the largest iPhone, light and dark. (Named for what it checks, not
// numbered, so it cannot collide with another copy's e2e-v8.) Runs its own server on port 8775.
const { chromium, devices } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-layout');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.join(__dirname, '..', 'song-catcher');
const PORT = 8775, URL = `http://localhost:${PORT}/`;
const MARY = path.join(__dirname, 'mary.wav');
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };
const section = (t) => console.log('\n== ' + t);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(r);
});
async function openApp(browser, opts) {
  const context = await browser.newContext(Object.assign({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 1200, height: 900 } }, opts || {}));
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(URL);
  await page.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  return { context, page };
}
const ready = (p, ms) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: ms || 20000 });
const tab = async (p, t) => { await p.click(`#nav [data-tab="${t}"]`); await p.waitForFunction((t) => SCCore.view === ({ capture: 'home' }[t] || t), t); };
const errorsOk = (p, where) => ok(p.errors.length === 0, `No script errors (${where})` + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'],
  });

  /* ------------------------------------------------------------ */
  section('1. Every screen fits a phone');
  for (const scheme of ['light', 'dark']) {
    const bad = [];
    for (const w of [320, 375, 390, 430]) {
      const { context, page: p } = await openApp(browser, Object.assign({}, devices['iPhone 13'], { viewport: { width: w, height: 800 }, colorScheme: scheme, permissions: ['microphone'] }));
      if (w === 320) { await p.setInputFiles('#fileAudio', MARY); await ready(p); }
      const views = w === 320 ? ['edit', 'capture', 'songs', 'write', 'perform', 'tuner'] : ['capture', 'songs', 'write', 'perform', 'tuner'];
      for (const v of views) {
        if (v !== 'edit') await tab(p, v);
        if (v === 'songs') { await p.click('#newSong'); await p.waitForFunction(() => SCCore.view === 'write'); }
        if (v === 'perform') await p.click('#newSetlist');
        await p.waitForTimeout(150);
        const r = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, rows: new Set([...document.querySelectorAll('#nav button')].map((x) => x.offsetTop)).size }));
        if (r.sw > r.iw || r.rows > 1) bad.push(`${w} pt ${v}: ${r.sw} wide, menu on ${r.rows} rows`);
      }
      if (w === 390) await p.screenshot({ path: `${OUT}/${scheme}-tuner-390.png` });
      if (p.errors.length) bad.push('script errors: ' + p.errors.join(' | '));
      await context.close();
    }
    ok(!bad.length, `${scheme}: at 320, 375, 390 and 430 points wide, no screen scrolls sideways and the menu stays on one row` + (bad.length ? ': ' + bad.join('; ') : ''));
  }

  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
