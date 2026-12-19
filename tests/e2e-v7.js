// Song Catcher 0.6.1 — release checks: a 4-minute recording on a phone-sized screen, a recording
// made with the microphone becoming a song and surviving a reload, the rescue panel on every
// screen, one user of the sound at a time, the share sheet cancelled and completed, PDF charts on
// stage with a fallback, and backups that never need the whole library as one string in memory.
// Runs its own small server on port 8770.
const { chromium, devices } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const SC = require('../song-catcher/detect.js');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-v7');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.join(__dirname, '..', 'song-catcher');
const PORT = 8770, URL = `http://localhost:${PORT}/`;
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

/* ---------- test material ---------- */
// A sung phrase, one breath with re-attacks: notes [midi, seconds]
function sing(notes, sr = 22050) {
  const starts = []; let T = 0; for (const [, d] of notes) { starts.push(T); T += d; }
  const n = Math.round((T + 0.4) * sr), x = new Float32Array(n);
  let ph = 0, k = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr; if (t > T) break;
    while (k + 1 < starts.length && t >= starts[k + 1]) k++;
    ph += 2 * Math.PI * 440 * Math.pow(2, (notes[k][0] - 69) / 12) / sr;
    let env = Math.min(1, t / 0.03, (T - t) / 0.03);
    for (const s of starts.slice(Math.max(1, k), k + 2)) env *= 1 - 0.9 * Math.exp(-(((t - s) / 0.025) ** 2));
    x[i] = 0.25 * env * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph) + 0.15 * Math.sin(4 * ph));
  }
  return Buffer.from(SC.encodeWav(SC.floatToInt16(x), sr));
}
const tune = [60, 62, 64, 65, 67, 65, 64, 62];
const LONG = path.join(OUT, 'four-minutes.wav');
fs.writeFileSync(LONG, sing(Array.from({ length: 480 }, (_, i) => [tune[i % 8], 0.5])));
// A small, valid one-page PDF chart
function pdf(text) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const stream = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const PDF = path.join(OUT, 'Test chart (fictional).pdf');
fs.writeFileSync(PDF, pdf('[G]A fictional test chart'));

/* ---------- page helpers ---------- */
const INIT = () => {
  window.__fail = {};
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...a) {
    if (window.__fail[this.name]) throw new DOMException('Simulated full storage', 'QuotaExceededError');
    return put.apply(this, a);
  };
  // every sound element the app plays, to see what is still playing
  window.__media = [];
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { if (!window.__media.includes(this)) window.__media.push(this); return play.call(this); };
  // a share sheet that can be told to be cancelled
  window.__shares = []; window.__shareMode = 'cancel';
  navigator.canShare = () => true;
  navigator.share = async (d) => { window.__shares.push({ name: d.files && d.files[0] && d.files[0].name, type: d.files && d.files[0] && d.files[0].type, size: d.files && d.files[0] && d.files[0].size }); if (window.__shareMode === 'cancel') throw new DOMException('Share canceled', 'AbortError'); };
};
async function openApp(browser, opts) {
  const context = await browser.newContext(Object.assign({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 1200, height: 900 } }, opts || {}));
  await context.addInitScript(INIT);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(URL);
  await page.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  return { context, page };
}
const noticeText = async (p) => (await p.textContent('#notice')).replace(/OK$/, '').trim();
async function waitNotice(p, re, ms) { await p.waitForFunction((s) => new RegExp(s).test(document.querySelector('#notice').textContent), re.source, { timeout: ms || 15000 }); return noticeText(p); }
const ready = (p, ms) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: ms || 20000 });
const idb = (p, fn, arg) => p.evaluate(`(async () => {
  const d = await new Promise((r, j) => { const q = indexedDB.open('song-catcher'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
  const R = (q) => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const all = (s) => R(d.transaction(s).objectStore(s).getAll());
  const get = (s, k) => R(d.transaction(s).objectStore(s).get(k));
  try { return await (${fn.toString()})(d, ${JSON.stringify(arg === undefined ? null : arg)}, all, get, R); } finally { d.close(); }
})()`);
async function grab(p, click, name) {
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), click()]);
  const file = path.join(OUT, name || d.suggestedFilename());
  await d.saveAs(file);
  return file;
}
const tab = async (p, t) => { await p.click(`#nav [data-tab="${t}"]`); await p.waitForFunction((t) => SCCore.view === ({ capture: 'home' }[t] || t), t); };
const songSaved = (p) => p.waitForFunction(() => document.querySelector('#wSave').textContent.startsWith('✓'), null, { timeout: 5000 });
async function modalPick(p, titleRe, sel) {
  await p.waitForFunction((s) => { const d = document.querySelector('#modal'); return d.open && new RegExp(s).test(document.querySelector('#mdTitle').textContent); }, titleRe.source, { timeout: 8000 });
  await p.click('#mdButtons ' + sel);
  await p.waitForTimeout(80);
}
const errorsOk = (p, where) => ok(p.errors.length === 0, `No script errors (${where})` + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));
const showNote = (page, i) => page.evaluate((i) => {
  document.querySelector('.roll-wrap').scrollIntoView({ block: 'center' });
  const sc = document.querySelector('#rollScroll'), n = SongCatcher.cur.idea.notes[i], z = SongCatcher.cur.idea.view.zoom;
  sc.scrollLeft = n.start * z - 40;
  const r = document.querySelector('#roll').getBoundingClientRect();
  sc.scrollTop = Math.max(0, SongCatcher.noteBox(i).y - r.top - 80);
  return new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res(SongCatcher.noteBox(i)))));
}, i);

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required', '--js-flags=--expose-gc'],
  });
  const phone = Object.assign({}, devices['iPhone 13'], { permissions: ['microphone'], acceptDownloads: true });

  /* ------------------------------------------------------------ */
  section('1. A 4-minute recording on an iPhone-sized screen (3x)');
  let { context, page: p } = await openApp(browser, phone);
  const t0 = Date.now();
  await p.setInputFiles('#fileAudio', LONG);
  await ready(p, 120000);
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  let info = await p.evaluate(() => { const r = document.querySelector('#roll'), u = document.querySelector('#ruler'); return { roll: r.width * r.height, ruler: u.width * u.height, notes: SongCatcher.cur.idea.notes.length, dur: SongCatcher.cur.idea.duration }; });
  ok(info.notes === 480 && Math.abs(info.dur - 240.4) < 0.1, `All 480 notes of the 4-minute recording are found (${info.notes}; ${secs} s to import and detect in this test browser)`);
  ok(info.roll <= 16777216 && info.ruler <= 16777216, `The note grid stays within Safari's canvas limit (${(info.roll / 1e6).toFixed(1)} million pixels of 16.8)`);
  const last = info.notes - 1, b = await showNote(p, last);
  await p.touchscreen.tap((b.x0 + b.x1) / 2, b.y);
  ok(await p.evaluate((i) => SongCatcher.cur.sel === SongCatcher.cur.idea.notes[i].id, last), 'The last note, 4 minutes in, can be reached and tapped');
  // copy, check, reopen
  const copy = await grab(p, async () => { await p.click('#xCopy'); }, 'four-minutes-copy.json');
  const C1 = JSON.parse(fs.readFileSync(copy, 'utf8'));
  ok(C1.items.length === 1 && C1.items[0].idea.notes.length === 480 && Buffer.from(C1.items[0].audio.data, 'base64').equals(fs.readFileSync(LONG)), `The copy holds all 480 notes and the recording byte for byte (${(fs.statSync(copy).size / 1048576).toFixed(1)} MB file)`);
  await p.click('#goHome');
  await p.setInputFiles('#fileCheck', copy);
  let t = await waitNotice(p, /Checked/);
  ok(/1 idea matches exactly/.test(t), 'Check a saved file confirms the 4-minute copy');
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db);
  await p.click('#ideaList li button');
  await p.waitForSelector('#edit:not([hidden])');
  ok(await p.evaluate(() => SongCatcher.cur.idea.notes.length) === 480, 'After closing and reopening, all 480 notes are still there');
  errorsOk(p, '4 minutes');
  await context.close();

  /* ------------------------------------------------------------ */
  section('2. A microphone recording becomes a song, and both survive a reload');
  ({ context, page: p } = await openApp(browser));
  await p.click('#btnRecord');
  await p.waitForTimeout(3200);
  await p.click('#btnStop');
  await ready(p);
  const rec = await p.evaluate(() => ({ id: SongCatcher.cur.idea.id, crc: SongCatcher.cur.idea.audioCrc, dur: SongCatcher.cur.idea.duration, notes: SongCatcher.cur.idea.notes.length }));
  ok(rec.dur > 2.5 && rec.notes > 0, `Recorded ${rec.dur.toFixed(1)} s with the microphone; ${rec.notes} notes found`);
  await p.click('#ideaSong button:has-text("Make it a song")');
  await p.waitForFunction(() => SCCore.view === 'write');
  await p.fill('#wTitle', 'Mic Song (test)');
  await p.fill('#wDraft', '[C]A line for the [G]test');
  await songSaved(p);
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db);
  info = await idb(p, async (d, id, all, get) => { const s = (await all('songs'))[0]; const au = await get('audio', s.recordingIds[0]); return { title: s.title, draft: s.draft, link: s.recordingIds[0] === id, crc: au && SC.crc32(new Uint8Array(au.buf)) }; }, rec.id);
  ok(info.title === 'Mic Song (test)' && info.draft === '[C]A line for the [G]test' && info.link && info.crc === rec.crc, 'After a reload the song, its words and its link to the recording are intact, and the recording matches byte for byte');
  errorsOk(p, 'microphone to song');

  /* ------------------------------------------------------------ */
  section('3. One user of the sound at a time');
  await tab(p, 'songs');
  await p.click('#songList button[data-song]');
  await p.waitForFunction(() => SCCore.view === 'write');
  await p.click('#wRecordings button:has-text("Play")');
  await p.waitForFunction(() => window.__media.some((m) => !m.paused), null, { timeout: 5000 }).catch(() => {});
  ok(await p.evaluate(() => window.__media.some((m) => !m.paused)), 'A song’s recording plays in Write');
  await p.click('#wScratch');
  await p.waitForFunction(() => SCCore.view === 'rec');
  ok(await p.evaluate(() => window.__media.every((m) => m.paused)), 'Recording a scratch take stops it first, so the microphone does not pick it up');
  await p.click('#nav [data-tab="tuner"]');
  await p.waitForTimeout(200);
  ok(await p.evaluate(() => SCCore.view === 'rec') && /Stop the recording first/.test(await noticeText(p)), 'The Tuner (or any other screen) cannot be opened during a recording');
  await p.waitForTimeout(1200);
  await p.click('#btnStop');
  await ready(p);
  ok((await idb(p, async (d, a, all) => (await all('songs'))[0].recordingIds.length)) === 2, 'The scratch take is linked to the song');
  errorsOk(p, 'sound');
  await context.close();

  /* ------------------------------------------------------------ */
  section('4. The rescue panel stays on every screen');
  ({ context, page: p } = await openApp(browser));
  await p.click('#btnRecord');
  await p.waitForTimeout(1500);
  await p.evaluate(() => { window.__fail.chunks = true; window.__fail.audio = true; window.__fail.ideas = true; });
  await p.waitForSelector('#rescue:not([hidden])', { timeout: 10000 });
  await p.evaluate(() => (window.__fail = {}));
  const seen = [];
  for (const v of ['songs', 'write', 'perform', 'tuner', 'capture']) { await tab(p, v); if (await p.isVisible('#rescue [data-act="download"]')) seen.push(v); }
  await p.click('#newSetlist').catch(() => {});
  ok(seen.length === 5, `The red rescue panel, with its download button, stays on Capture, Songs, Write, Perform and Tuner (${seen.join(', ')})`);
  await tab(p, 'songs');
  await p.click('#newSong');
  await p.waitForFunction(() => SCCore.view === 'write');
  ok(await p.isVisible('#rescue [data-act="download"]'), 'It stays while a new song is being written');
  errorsOk(p, 'rescue');
  await context.close();

  /* ------------------------------------------------------------ */
  section('5. The share sheet: cancelled or completed, never called "saved"');
  ({ context, page: p } = await openApp(browser, phone));
  await p.setInputFiles('#fileAudio', MARY);
  await ready(p);
  await p.click('#xCopy');
  await p.waitForSelector('#notice button:has-text("Share or Save to Files")');
  await p.click('#notice button:has-text("Share or Save to Files")');
  t = await waitNotice(p, /cancelled/);
  ok(/Sharing was cancelled, so nothing was saved through the share sheet/.test(t) && await p.isVisible('#notice button:has-text("Share or Save to Files")'), 'Cancelled: it says nothing was saved that way, and offers to try again');
  ok(!/Copy checked|checked copy/.test(await p.textContent('#exportState')), 'The idea is not marked as having a checked copy');
  await p.evaluate(() => (window.__shareMode = 'ok'));
  await p.click('#notice button:has-text("Share or Save to Files")');
  t = await waitNotice(p, /^Shared/);
  ok(/cannot see where it went; to confirm a saved copy, use “Check a saved file”/.test(t) && !/Copy checked/.test(await p.textContent('#exportState')), 'Completed: it still says only “Check a saved file” can confirm a saved copy');
  ok(await p.evaluate(() => window.__shares.length === 2 && window.__shares.every((s) => /Song Catcher copy\.json$/.test(s.name) && s.size > 1000)), 'The share sheet was given the real file both times');
  errorsOk(p, 'share');

  /* ------------------------------------------------------------ */
  section('6. A PDF chart on stage, with a fallback that always works');
  await p.click('#ideaSong button:has-text("Make it a song")');
  await p.waitForFunction(() => SCCore.view === 'write');
  await p.fill('#wTitle', 'PDF Song (test)');
  await p.setInputFiles('#wFile', PDF);
  await p.waitForSelector('#wFiles li[data-file]');
  await p.click('#wFiles button:has-text("Show when performing")');
  await songSaved(p);
  await p.click('#wFiles button:has-text("View")');
  await p.waitForFunction(() => document.querySelector('#modal').open);
  ok(/only its first page shows \(as on iPhone\)/.test(await p.textContent('#mdBody')) && await p.isVisible('#mdButtons button:has-text("Share or Save to Files")'), 'Viewing the PDF in Write: it explains the first-page limit and offers the share sheet');
  await p.click('#mdButtons button:has-text("Share or Save to Files")');
  await p.waitForTimeout(200);
  ok(await p.evaluate(() => window.__shares.slice(-1)[0].type === 'application/pdf' && /\.pdf$/.test(window.__shares.slice(-1)[0].name)), 'The share sheet gets the PDF itself (to open in Files or Books)');
  const fileCrc = await idb(p, async (d, a, all) => { const f = (await all('files'))[0]; return SC.crc32(new Uint8Array(f.buf)); });
  ok(fileCrc === SC.crc32(new Uint8Array(fs.readFileSync(PDF))), 'The PDF is kept byte for byte');
  await tab(p, 'perform');
  await p.click('#newSetlist');
  await p.fill('#sAddSearch', 'PDF Song');
  await p.click('#sAddResults button:has-text("PDF Song")');
  await p.waitForFunction(() => document.querySelectorAll('#sItems li').length === 1);
  await p.click('#sPrepare');
  await p.waitForSelector('#sChecks .check-list li');
  const checks = await p.$$eval('#sChecks .check-list li', (a) => a.map((x) => x.className + ' ' + x.textContent));
  ok(checks.some((c) => /^ok .*1 attachment shown on stage is on this device and intact/.test(c)) && checks.some((c) => /^info .*may show only its first page.*“full screen” button opens the whole PDF/.test(c)), 'Prepare: the PDF is checked byte for byte, with a note about iPhone and the full-screen button');
  await p.click('#sStart');
  await p.waitForFunction(() => SCCore.view === 'stage');
  ok(await p.isVisible('#stChart .stage-pdf iframe[sandbox]') && await p.isVisible('#stChart button:has-text("full screen")') && await p.isVisible('#stChart button:has-text("Open in Files or Books")'), 'Stage: the PDF, a full-screen button and an “Open in Files or Books” button');
  // (This test browser has no PDF viewer, so what the new window shows cannot be seen here; check
  // instead that it is given the PDF stored on the device, byte for byte.)
  await p.evaluate(() => { window.__opened = []; const o = window.open; window.open = (u, ...a) => { window.__opened.push(u); return o.call(window, u, ...a); }; });
  // Chrome 159 can click while the stage is still settling its scroll layout. Explicitly scroll the
  // real button into view and let layout settle; do not substitute a synthetic DOM click.
  // Harness stabilization: Vibe Computer Code, 2026-12-18.
  const pdfButton = p.locator('#stChart button:has-text("full screen")');
  await pdfButton.scrollIntoViewIfNeeded(); await p.waitForTimeout(200);
  await pdfButton.click();
  await p.waitForFunction(() => window.__opened.length > 0, null, { timeout: 5000 });
  const opened = await p.evaluate(async () => { const u = window.__opened[0]; if (!u) return null; const b = new Uint8Array(await (await fetch(u)).arrayBuffer()); return { u, crc: SC.crc32(b) }; });
  ok(opened && /^blob:/.test(opened.u) && opened.crc === fileCrc, 'The full-screen button opens the PDF stored on the device, byte for byte, so it works offline');
  errorsOk(p, 'PDF');
  await context.close();

  /* ------------------------------------------------------------ */
  section('7. Backups never hold the whole library as one string in memory');
  const N = 8, perSec = 60, sr = 48000, items = [];
  for (let k = 0; k < N; k++) {
    const x = new Float32Array(perSec * sr);
    for (let i = 0; i < x.length; i++) x[i] = 0.2 * Math.sin(2 * Math.PI * (200 + 30 * k) * i / sr);
    const wav = Buffer.from(SC.encodeWav(SC.floatToInt16(x), sr)), crc = SC.crc32(new Uint8Array(wav));
    items.push({ idea: { id: 'idea_big_' + k, title: 'Big ' + (k + 1), notes: [], octaveMode: 'auto', cleared: [], audioCrc: crc, audioSize: wav.length, duration: perSec, analyzedAt: 1 }, audio: { name: 'big.wav', mime: 'audio/wav', size: wav.length, crc, data: wav.toString('base64') } });
  }
  const BIG = path.join(OUT, 'big-backup.json');
  fs.writeFileSync(BIG, JSON.stringify({ format: 'song-catcher', kind: 'backup', version: 2, app: 'test', exportedAt: Date.now(), items, songs: [], setlists: [], files: [], settings: [] }));
  const bigMB = fs.statSync(BIG).size / 1048576;
  ({ context, page: p } = await openApp(browser));
  const cdp = await context.newCDPSession(p);
  await cdp.send('Performance.enable');
  const peak = async (fn) => {
    await p.evaluate(() => window.gc && window.gc());
    let top = 0, on = true;
    // memory still in use at each moment (collected first, so short-lived pieces already let go of do not count;
    // without this the peak depends on when the browser happens to tidy up: 24 MB on one machine, 55 MB on another)
    const loop = (async () => { while (on) { await p.evaluate(() => window.gc && window.gc()).catch(() => {}); const m = await cdp.send('Performance.getMetrics'); top = Math.max(top, m.metrics.find((x) => x.name === 'JSHeapUsedSize').value); await new Promise((r) => setTimeout(r, 25)); } })();
    await fn(); on = false; await loop;
    return top / 1048576;
  };
  const restorePeak = await peak(async () => { await p.setInputFiles('#fileRestore', BIG); await waitNotice(p, /Restore finished/, 120000); });
  const made = path.join(OUT, 'big-made.json');
  const backupPeak = await peak(async () => { await tab(p, 'capture'); await grab(p, () => p.click('#btnBackup'), 'big-made.json'); });
  const checkPeak = await peak(async () => { await p.setInputFiles('#fileCheck', made); await waitNotice(p, /Checked/, 120000); });
  ok(/8 ideas match exactly/.test(await noticeText(p)), 'The 8 one-minute recordings restore, back up and check exactly');
  const limit = bigMB / 2;
  ok(restorePeak < limit && backupPeak < limit && checkPeak < limit, `Page memory stays well below the ${bigMB.toFixed(0)} MB file size (peaks: restore ${restorePeak.toFixed(0)} MB, backup ${backupPeak.toFixed(0)} MB, check ${checkPeak.toFixed(0)} MB; version 0.6.0 needed at least the file size)`);
  errorsOk(p, 'large backup');
  await context.close();

  /* ------------------------------------------------------------ */
  section('8. A new version never interrupts a recording or unsaved writing');
  ({ context, page: p } = await openApp(browser));
  await p.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 10000 });
  await p.reload(); // now opened from the saved copy, as on a phone after the first visit
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db);
  await p.click('#btnRecord');
  await p.waitForTimeout(1200);
  await p.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')));
  await p.waitForTimeout(300);
  ok(await p.evaluate(() => SCCore.updateReady && SongCatcher.rec.active) && await p.isHidden('#update'), 'A new version arriving during a recording is not offered, and the recording carries on');
  await p.click('#btnStop');
  await ready(p);
  ok(await p.isVisible('#update'), 'Once the recording is saved, the new version is offered');
  await tab(p, 'songs');
  await p.click('#newSong');
  await p.waitForFunction(() => SCCore.view === 'write');
  await p.fill('#wTitle', 'Half-typed (test)');
  await p.fill('#wDraft', 'A line typed just before the update');
  await p.click('#update button:has-text("Use it now")'); // within the half second before the automatic save
  await p.waitForFunction(() => window.SCCore && SCCore.db && SCCore.view === 'home', null, { timeout: 15000 });
  const kept = await idb(p, async (d, a, all) => (await all('songs')).map((x) => x.title + ': ' + x.draft));
  ok(kept.includes('Half-typed (test): A line typed just before the update'), 'Choosing “Use it now” while typing saves the words first (' + kept.join('; ') + ')');
  errorsOk(p, 'updates');
  await context.close();

  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
