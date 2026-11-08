// Song Catcher v0.9.5: two fingers on the note grid, on a touch screen (iPhone-sized Chromium with touch,
// real touch input through the browser's debugging protocol; not Safari): pinching out zooms in around the
// spot between the fingers, pinching in zooms out, the zoom is kept with the idea, and a second finger during
// a one-finger note drag still puts the note back. Runs its own server on port 8783.
const { chromium, devices } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs');
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8783, URL = `http://localhost:${PORT}/`;
const MARY = path.join(__dirname, 'mary.wav');
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(r);
});

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext(Object.assign({}, devices['iPhone 13'], { permissions: ['microphone'] }));
  const p = await context.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(URL);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#btnRecord'); await p.waitForTimeout(2600); await p.click('#btnStop');
  await p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 20000 });
  await p.waitForTimeout(400);
  const cdp = await context.newCDPSession(p);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
  await p.evaluate(() => document.querySelector('#roll').scrollIntoView({ block: 'center' })); await p.waitForTimeout(200);
  const box = await p.evaluate(() => { const r = document.querySelector('#roll').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  const cy = box.y + box.h * 0.6, mid = box.x + box.w / 2;
  const state = () => p.evaluate(() => ({ z: SongCatcher.cur.idea.view.zoom, slider: +document.querySelector('#zoom').value, notes: JSON.stringify(SongCatcher.cur.idea.notes.map((n) => [n.start, n.end, n.midi])),
    tMid: (document.querySelector('#roll').getBoundingClientRect().left + document.querySelector('#roll').getBoundingClientRect().width / 2 - document.querySelector('#rollSpace').getBoundingClientRect().left) / SongCatcher.cur.idea.view.zoom }));
  const s0 = await state();
  // pinch out: two fingers 60 px apart move to 180 px apart (three times the distance)
  await touch('touchStart', [[mid - 30, cy], [mid + 30, cy]]);
  for (let k = 1; k <= 6; k++) { await touch('touchMove', [[mid - 30 - 10 * k, cy], [mid + 30 + 10 * k, cy]]); await p.waitForTimeout(40); }
  await touch('touchEnd', []); await p.waitForTimeout(200);
  const s1 = await state();
  ok(s1.z > s0.z * 2.5 && s1.slider === s1.z && s1.notes === s0.notes, `Pinching out zooms in (${s0.z} → ${s1.z}), the zoom slider follows, and no note moves`);
  ok(Math.abs(s1.tMid - s0.tMid) < 0.12, `The moment between the fingers stays under them (${s0.tMid.toFixed(2)} s → ${s1.tMid.toFixed(2)} s)`);
  await touch('touchStart', [[mid - 90, cy], [mid + 90, cy]]);
  for (let k = 1; k <= 6; k++) { await touch('touchMove', [[mid - 90 + 10 * k, cy], [mid + 90 - 10 * k, cy]]); await p.waitForTimeout(40); }
  await touch('touchEnd', []); await p.waitForTimeout(200);
  const s2 = await state();
  ok(s2.z < s1.z / 2 && s2.notes === s0.notes, `Pinching in zooms back out (${s1.z} → ${s2.z})`);
  await p.waitForTimeout(1200);
  ok(await p.evaluate(async () => (await SCCore.store.get('ideas', SongCatcher.cur.idea.id)).view.zoom) === s2.z, 'The zoom is kept with the idea, as the slider\'s is');
  // one finger drags a note, a second finger lands: the note goes back where it was
  const nb = await p.evaluate(() => SongCatcher.noteBox(1));
  await p.evaluate(() => { const sc = document.querySelector('#rollScroll'); sc.scrollLeft = 0; });
  const nb2 = await p.evaluate(() => SongCatcher.noteBox(1));
  const nx = (nb2.x0 + nb2.x1) / 2, ny = nb2.y;
  await touch('touchStart', [[nx, ny]]);
  for (let k = 1; k <= 4; k++) { await touch('touchMove', [[nx, ny - 15 * k]]); await p.waitForTimeout(30); }
  const during = await p.evaluate(() => SongCatcher.cur.idea.notes[1].midi);
  await touch('touchMove', [[nx, ny - 60], [nx + 120, ny]]);
  await touch('touchEnd', []); await p.waitForTimeout(200);
  const after = await p.evaluate(() => JSON.stringify(SongCatcher.cur.idea.notes.map((n) => [n.start, n.end, n.midi])));
  ok(during !== JSON.parse(s0.notes)[1][2] && after === s0.notes, `A second finger during a note drag puts the note back (it had moved to ${during}; now as before)`);
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
