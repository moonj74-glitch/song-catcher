// Song Catcher 0.5.0 — long recordings on the note grid, real singing in the app, opening with a
// weak signal, honest copies of a damaged recording, and leaving the page while recording.
const { chromium, devices } = require('./pw.js');
const path = require('path'), fs = require('fs'), os = require('os');
const SC = require('../song-catcher/detect.js');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-v5');
fs.mkdirSync(OUT, { recursive: true });
const URL = process.env.SC_URL || 'http://localhost:8765/';
const MARY = path.join(__dirname, 'mary.wav');
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };
const section = (t) => console.log('\n== ' + t);
const noticeText = async (p) => (await p.textContent('#notice')).replace(/OK$/, '').trim();
const ready = (p, ms) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: ms || 20000 });

// A sung phrase: notes [midi, seconds], one breath, optional scoops, vibrato and re-attacks.
function sing(notes, { scoop = 0, vib = 0, sr = 22050 } = {}) {
  const starts = []; let T = 0; for (const [, d] of notes) { starts.push(T); T += d; }
  const n = Math.round((T + 0.4) * sr), x = new Float32Array(n);
  let ph = 0, k = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr; if (t > T) break;
    while (k + 1 < starts.length && t >= starts[k + 1]) k++;
    const u = t - starts[k];
    const m = notes[k][0] - (scoop && u < 0.12 ? scoop * (1 - u / 0.12) : 0) + vib * Math.sin(2 * Math.PI * 5.5 * t);
    ph += 2 * Math.PI * 440 * Math.pow(2, (m - 69) / 12) / sr;
    let env = Math.min(1, t / 0.03, (T - t) / 0.03);
    for (const s of starts.slice(Math.max(1, k), k + 2)) env *= 1 - 0.9 * Math.exp(-(((t - s) / 0.025) ** 2));
    x[i] = 0.25 * env * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph) + 0.15 * Math.sin(4 * ph));
  }
  return Buffer.from(SC.encodeWav(SC.floatToInt16(x), sr));
}
const LONG = path.join(OUT, 'long-100s.wav');
const tune = [60, 62, 64, 65, 67, 65, 64, 62];
fs.writeFileSync(LONG, sing(Array.from({ length: 200 }, (_, i) => [tune[i % 8], 0.5])));
const SUNG = path.join(OUT, 'scoops-and-vibrato.wav');
const sungTune = [57, 60, 62, 64, 62, 60, 59, 57];
fs.writeFileSync(SUNG, sing(sungTune.map((m) => [m, 0.55]), { scoop: 1.5, vib: 0.6 }));

async function open(browser, opts, init) {
  const context = await browser.newContext(Object.assign({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 1200, height: 900 } }, opts || {}));
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(URL);
  await page.waitForSelector('#home:not([hidden])');
  return { context, page };
}
// scrolls the grid to show note i and returns where it is on screen
const showNote = (page, i) => page.evaluate((i) => {
  document.querySelector('.roll-wrap').scrollIntoView({ block: 'center' });
  const sc = document.querySelector('#rollScroll'), n = SongCatcher.cur.idea.notes[i], z = SongCatcher.cur.idea.view.zoom;
  sc.scrollLeft = n.start * z - 40;
  const r = document.querySelector('#roll').getBoundingClientRect();
  sc.scrollTop = Math.max(0, SongCatcher.noteBox(i).y - r.top - 80);
  return new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res(SongCatcher.noteBox(i)))));
}, i);

(async () => {
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'],
  });

  /* ------------------------------------------------------------ */
  section('1. A long recording on an iPhone-sized screen (3x)');
  let { context, page } = await open(browser, Object.assign({}, devices['iPhone 13'], { permissions: ['microphone'], acceptDownloads: true }));
  await page.setInputFiles('#fileAudio', LONG);
  await ready(page, 60000);
  let info = await page.evaluate(() => { const r = document.querySelector('#roll'), u = document.querySelector('#ruler'); return { roll: r.width * r.height, ruler: u.width * u.height, w: r.width, dpr: devicePixelRatio, vw: document.querySelector('#rollScroll').clientWidth, notes: SongCatcher.cur.idea.notes.length }; });
  ok(info.roll <= 16777216 && info.ruler <= 16777216, `The note grid stays within Safari's canvas limit (${(info.roll / 1e6).toFixed(1)} million pixels; the limit is 16.8; version 0.4.0 needed about 50)`);
  ok(info.w <= Math.ceil(info.vw * info.dpr) + 1, `Only the visible part is drawn (${info.w} pixels wide for a ${info.vw}-point-wide window)`);
  ok(info.notes === 200, `All 200 notes of the 100-second recording are found (${info.notes})`);
  let last = info.notes - 1, b = await showNote(page, last);
  await page.touchscreen.tap((b.x0 + b.x1) / 2, b.y);
  ok(await page.evaluate((i) => SongCatcher.cur.sel === SongCatcher.cur.idea.notes[i].id, last), 'After scrolling to the end, tapping the last note selects it: ' + (await page.textContent('#selInfo')));
  await (await page.$('.roll-wrap')).screenshot({ path: OUT + '/iphone-long-end.png' });
  ok(page.errors.length === 0, 'No script errors' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  await context.close();

  /* ------------------------------------------------------------ */
  section('2. The end of a long recording is reachable at the highest zoom (PC)');
  ({ context, page } = await open(browser, { deviceScaleFactor: 1.5 }));
  await page.setInputFiles('#fileAudio', LONG);
  await ready(page, 60000);
  await page.evaluate(() => { const z = document.querySelector('#zoom'); z.value = '400'; z.dispatchEvent(new Event('input')); });
  const space = await page.evaluate(() => parseFloat(document.querySelector('#rollSpace').style.width));
  ok(space >= 100 * 400, `The grid scrolls over the whole recording at the highest zoom (${space} points; version 0.4.0 stopped at 30000, about 75 seconds)`);
  last = (await page.evaluate(() => SongCatcher.cur.idea.notes.length)) - 1;
  b = await showNote(page, last);
  await page.mouse.click((b.x0 + b.x1) / 2, b.y);
  ok(await page.evaluate((i) => SongCatcher.cur.sel === SongCatcher.cur.idea.notes[i].id, last), 'Clicking the last note selects it: ' + (await page.textContent('#selInfo')));
  // the time strip at the end of the recording places the cursor there
  const rb = await page.evaluate(() => document.querySelector('#ruler').getBoundingClientRect().toJSON());
  const dur = await page.evaluate(() => SongCatcher.cur.idea.duration);
  await page.mouse.click(rb.x + rb.width - 60 - 0.5 * 400, rb.y + 10); // half a second before the end
  let cursor = await page.evaluate(() => SongCatcher.cur.idea.view.cursor);
  ok(Math.abs(cursor - (dur - 0.5)) < 0.05, `The time strip works at the end of the recording too (cursor at ${cursor.toFixed(2)} s of ${dur.toFixed(2)})`);
  await page.mouse.click(rb.x + rb.width - 20, rb.y + 10); // just past the end
  cursor = await page.evaluate(() => SongCatcher.cur.idea.view.cursor);
  ok(Math.abs(cursor - dur) < 0.01 && page.errors.length === 0, 'Tapping the time strip just past the end puts the cursor at the end (version 0.4.0 stopped with an error here)' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  // a very long pitch line (like a 2-hour recording) must not break the editor
  await page.evaluate(() => { const l = SongCatcher.cur.idea.line; window.__m = l.m; l.m = new Array(700000).fill(60.2); document.querySelector('#showLine').dispatchEvent(new Event('change')); l.m = window.__m; });
  ok(page.errors.length === 0, 'A pitch line with 700,000 readings does not break the editor' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  await context.close();

  /* ------------------------------------------------------------ */
  section('3. Real singing in the app: scoops into notes and wide vibrato');
  ({ context, page } = await open(browser));
  await page.setInputFiles('#fileAudio', SUNG);
  await ready(page);
  const got = await page.evaluate(() => SongCatcher.cur.idea.notes.map((n) => SC.midiName(n.midi)).join(' '));
  const want = sungTune.map(SC.midiName).join(' ');
  ok(got === want, `Every note scooped into from below and sung with vibrato (60 cents) comes out right: ${got}`);
  await context.close();

  /* ------------------------------------------------------------ */
  section('4. Opening with no signal or a weak one');
  // Its own little web server, which can be told to stop answering (a weak signal: requests hang).
  let hang = false;
  const ROOT = process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
  const srv = require('http').createServer((q, r) => {
    if (hang) return; // never answers
    let f = decodeURIComponent(q.url.split('?')[0]); if (f.endsWith('/')) f += 'index.html';
    fs.readFile(path.join(ROOT, path.normalize(f)), (e, d) => {
      if (e) { r.writeHead(404); r.end('not found'); return; }
      r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); r.end(d);
    });
  });
  await new Promise((res) => srv.listen(8767, res));
  const context4 = await browser.newContext(); page = await context4.newPage(); page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto('http://localhost:8767/'); await page.waitForSelector('#home:not([hidden])');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); await page.waitForSelector('#home:not([hidden])');
  ok(await page.evaluate(() => !!navigator.serviceWorker.controller), 'The offline copy is in place after the first visit');
  const cacheName = 'song-catcher-' + (await page.textContent('#ver'));
  const cached = await page.evaluate(async (name) => { const c = await caches.open(name); const ks = await c.keys(); const rs = await Promise.all(ks.map((k) => c.match(k))); return { n: ks.length, allOk: rs.every((r) => r && r.ok) }; }, cacheName);
  const appFiles = (fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').match(/const FILES = \[([^\]]*)\]/)[1].match(/'[^']*'/g) || []).length;
  ok(cached.n === appFiles && cached.allOk, `All ${appFiles} app files are kept, and only working copies (${cached.n} files)`);
  await page.evaluate(() => fetch('no-such-file.png').catch(() => null));
  ok(!(await page.evaluate(async (name) => !!(await (await caches.open(name)).match('no-such-file.png')), cacheName)), 'An error page is never kept in place of a file');
  hang = true;
  let t0 = Date.now();
  page.reload({ timeout: 20000 }).catch(() => {});
  const opened = await page.waitForFunction(() => document.querySelector('#home') && !document.querySelector('#home').hidden && document.querySelector('#ver').textContent, null, { timeout: 8000 }).then(() => true).catch(() => false);
  ok(opened, `With a signal that never answers, Song Catcher still opens at once (${((Date.now() - t0) / 1000).toFixed(1)} s; version 0.4.0 waited for the network and did not open)`);
  hang = false;
  context = context4;
  await context.setOffline(true);
  t0 = Date.now();
  await page.reload(); await page.waitForSelector('#home:not([hidden])', { timeout: 8000 });
  ok(Date.now() - t0 < 5000, 'With no connection at all, it opens too');
  await context.setOffline(false);
  // when a newer version has been fetched in the background, a small bar says so (not the message area)
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')));
  ok(await page.isVisible('#update') && /new version/.test(await page.textContent('#update')) && await page.isHidden('#notice'), 'A newer version is announced in its own small bar, never in place of a message');
  ok(page.errors.length === 0, 'No script errors' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  await context.close();
  srv.closeAllConnections && srv.closeAllConnections(); srv.close();

  /* ------------------------------------------------------------ */
  section('5. A damaged stored recording is never quietly accepted by an export');
  ({ context, page } = await open(browser));
  await page.setInputFiles('#fileAudio', MARY);
  await ready(page);
  const id = await page.evaluate(() => SongCatcher.cur.idea.id);
  const crcBefore = await page.evaluate(() => SongCatcher.cur.idea.audioCrc);
  await page.evaluate((id) => new Promise((res, rej) => {
    const rq = indexedDB.open('song-catcher');
    rq.onsuccess = () => {
      const t = rq.result.transaction('audio', 'readwrite'), s = t.objectStore('audio');
      s.get(id).onsuccess = (e) => { const a = e.target.result; const u = new Uint8Array(a.buf.slice(0)); u[5000] ^= 0x55; a.buf = u.buffer; s.put(a, id); };
      t.oncomplete = res; t.onerror = rej;
    };
  }), id);
  await page.click('#xCopy');
  await page.waitForFunction(() => /may be damaged/.test(document.querySelector('#notice').textContent));
  const t5 = await noticeText(page);
  ok(/may be damaged/.test(t5) && /Restore a backup or copy/.test(t5), 'Exporting a copy says the stored recording may be damaged: "' + t5.slice(0, 120) + '…"');
  const after = await page.evaluate((id) => new Promise((res) => { const rq = indexedDB.open('song-catcher'); rq.onsuccess = () => { rq.result.transaction('ideas').objectStore('ideas').get(id).onsuccess = (e) => res(e.target.result); }; }), id);
  ok(after.audioCrc === crcBefore, 'The original check value is kept, so the damage stays visible (version 0.4.0 replaced it)');
  ok(!after.exportRequestedKey, 'A copy of a damaged recording is not counted as a copy of the idea');
  await page.click('#goHome');
  await page.click('#btnBackup');
  await page.waitForFunction(() => /Backup download requested/.test(document.querySelector('#notice').textContent));
  ok(/may be damaged/.test(await noticeText(page)), 'A backup names the idea whose recording may be damaged');
  ok(page.errors.length === 0, 'No script errors' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  await context.close();

  /* ------------------------------------------------------------ */
  section('6. Leaving the page while recording stores what is held in memory at once');
  ({ context, page } = await open(browser));
  await page.click('#btnRecord');
  await page.waitForSelector('#rec:not([hidden])');
  await page.waitForFunction(() => SongCatcher.rec.partLen > 2000, null, { timeout: 5000 });
  const flushed = await page.evaluate(() => {
    const before = SongCatcher.rec.captured, held = SongCatcher.rec.partLen;
    Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const res = { held, left: SongCatcher.rec.partLen, stored: SongCatcher.rec.captured - before };
    delete document.visibilityState;
    return res;
  });
  ok(flushed.left === 0 && flushed.stored >= flushed.held, `Switching away hands the ${flushed.held} samples held in memory to storage at once (${flushed.left} left waiting)`);
  await page.waitForTimeout(800);
  await page.click('#btnStop');
  await ready(page);
  ok(await page.evaluate(() => SongCatcher.cur.idea.duration > 0.5), 'The recording carries on and is saved normally');
  ok(page.errors.length === 0, 'No script errors' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  await context.close();

  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
