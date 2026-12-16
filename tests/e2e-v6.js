// Song Catcher 0.6.0 — the song library milestone in a real browser: upgrading a 0.5.0 library,
// one song from a captured idea to the stage, a setlist frozen for a show, backups and copies that
// keep every link, importing a song list, backups with unfinished and rescued recordings, and the
// tuner with a known tone. Runs its own small server on port 8768.
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const SC = require('../song-catcher/detect.js');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-v6');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.join(__dirname, '..', 'song-catcher');
const PORT = 8768, URL = `http://localhost:${PORT}/`;
const MARY = path.join(__dirname, 'mary.wav');
const ICON = path.join(ROOT, 'icon-192.png');
const LIST = path.join(__dirname, 'fixtures', 'sample-song-list.csv');
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };
const section = (t) => console.log('\n== ' + t);

/* ---------- a small server: the app, plus an empty page for setting up old data ---------- */
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.wav': 'audio/wav' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  if (u === '/blank.html') { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end('<!doctype html><title>blank</title>'); return; }
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(r);
});

/* ---------- tones for the tuner (seamless loops, so the fake microphone never clicks) ---------- */
function tone(freq, file) {
  const sr = 48000, per = sr / freq;
  let best = 400, err = 1;
  for (let k = 400; k < 520; k++) { const e = Math.abs(k * per - Math.round(k * per)); if (e < err) { err = e; best = k; } }
  const n = Math.round(best * per), x = new Float32Array(n);
  for (let i = 0; i < n; i++) { const ph = 2 * Math.PI * freq * i / sr; x[i] = 0.3 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph)); }
  fs.writeFileSync(file, Buffer.from(SC.encodeWav(SC.floatToInt16(x), sr)));
  return file;
}
const A110 = tone(110, path.join(OUT, 'a2-110hz.wav'));
const A110SHARP = tone(110 * Math.pow(2, 15 / 1200), path.join(OUT, 'a2-plus15cents.wav'));

/* ---------- page helpers ---------- */
const INIT = () => {
  window.__fail = {};
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...a) {
    if (window.__fail[this.name]) throw new DOMException('Simulated full storage', 'QuotaExceededError');
    return put.apply(this, a);
  };
  window.__prints = 0; window.print = () => { window.__prints++; };
  window.__streams = [];
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => { const s = await gum(c); window.__streams.push(s); return s; };
  }
};
async function newContext(browser, opts) {
  const context = await browser.newContext(Object.assign({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 1200, height: 900 } }, opts || {}));
  await context.addInitScript(INIT);
  return context;
}
function watch(page) {
  page.errors = []; page.dialogs = []; page.dialogMode = 'accept';
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => { page.dialogs.push(d.type() + ': ' + d.message()); if (page.dialogMode === 'dismiss') d.dismiss(); else d.accept(); });
  return page;
}
// The app is ready once the home screen has been drawn from storage.
const booted = (p) => p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
async function openApp(browser, opts) {
  const context = await newContext(browser, opts);
  const page = watch(await context.newPage());
  await page.goto(URL);
  await booted(page);
  return { context, page };
}
const noticeText = async (p) => (await p.textContent('#notice')).replace(/OK$/, '').trim();
async function waitNotice(p, re, ms) { await p.waitForFunction((s) => new RegExp(s).test(document.querySelector('#notice').textContent), re.source, { timeout: ms || 15000 }); return noticeText(p); }
const ready = (p) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 20000 });
// raw IndexedDB, bypassing the app
// (Sent as one expression: the app's security rules forbid building code from text inside the page.)
const idb = (p, fn, arg) => p.evaluate(`(async () => {
  const d = await new Promise((r, j) => { const q = indexedDB.open('song-catcher'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
  const R = (q) => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const all = (s) => R(d.transaction(s).objectStore(s).getAll());
  const get = (s, k) => R(d.transaction(s).objectStore(s).get(k));
  try { return await (${fn.toString()})(d, ${JSON.stringify(arg === undefined ? null : arg)}, all, get, R); } finally { d.close(); }
})()`);
const crcOf = (buf) => SC.crc32(new Uint8Array(buf));
async function grab(p, click, name) {
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), click()]);
  const file = path.join(OUT, name || d.suggestedFilename());
  await d.saveAs(file);
  return file;
}
const tab = async (p, t) => { await p.click(`#nav [data-tab="${t}"]`); await p.waitForFunction((t) => SCCore.view === ({ capture: 'home' }[t] || t), t); };
// the app's own dialog (not the browser's)
async function modalPick(p, titleRe, sel) {
  await p.waitForFunction((s) => { const d = document.querySelector('#modal'); return d.open && new RegExp(s).test(document.querySelector('#mdTitle').textContent); }, titleRe.source, { timeout: 8000 });
  await p.click('#mdButtons ' + sel);
  await p.waitForTimeout(80);
}
const modalBody = (p) => p.textContent('#mdBody');
const setField = (p, sel, v) => p.$eval(sel, (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
const songSaved = (p) => p.waitForFunction(() => document.querySelector('#wSave').textContent.startsWith('✓'), null, { timeout: 5000 });
const chords = (p, sel) => p.$$eval(sel + ' .ch-chord', (a) => a.map((x) => x.textContent.trim()).filter(Boolean));
async function openSongByTitle(p, title) {
  await tab(p, 'songs');
  await p.fill('#songSearch', '');
  await p.dispatchEvent('#songSearch', 'input');
  await p.waitForSelector(`#songList button[data-song]:has-text("${title}")`);
  await p.click(`#songList button[data-song]:has-text("${title}")`);
  await p.waitForFunction(() => SCCore.view === 'write');
}
const errorsOk = (p, where) => ok(p.errors.length === 0, `No script errors (${where})` + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));

const DRAFT1 = `{c: Verse 1}
[A]Down by the [D]river where the [E]lanterns glow
[A]Paper boats are [D]drifting slow

[Chorus]
[D]Carry me [A]home`;
const DRAFT2 = DRAFT1.replace('Paper boats are', 'Paper lanterns') + '\n[E]One more line';

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'],
  });
  const maryBuf = fs.readFileSync(MARY), maryCrc = crcOf(maryBuf);
  const iconBuf = fs.readFileSync(ICON), iconCrc = crcOf(iconBuf);

  /* ------------------------------------------------------------ */
  section('1. Upgrading a library made by version 0.5.0');
  let context = await newContext(browser);
  const older = watch(await context.newPage());
  await older.goto(URL + 'blank.html');
  const oldIdea = {
    id: 'idea_old1', title: 'Old corrected idea', createdAt: 1760000000000, updatedAt: 1760000000000, lastOpenedAt: 1760000000000,
    source: 'import', audioName: 'mary.wav', audioMime: 'audio/wav', audioSize: maryBuf.length, duration: 3,
    notes: [{ id: 'n1', start: 0.1, end: 0.5, midi: 64, edited: true, span: [0.05, 0.62] }, { id: 'n2', start: 0.6, end: 1.0, midi: 62, edited: false, span: [0.6, 1.0] }],
    line: null, tuningCents: 0, sensitivity: 0.5, analyzedAt: 1760000000000, analysisError: '', octaveMode: '1', spacing: 'even',
    view: { zoom: 140, scroll: 0, cursor: 0 }, cleared: [[1.2, 1.6]], audioCrc: maryCrc, keySchema: 3,
    exportRequestedAt: 0, exportRequestedKey: '', verifiedAt: 0, verifiedKey: '',
  };
  // A real version-1 database, as 0.5.0 left it, with a corrected idea and an unfinished recording.
  // This page keeps its connection open, like an old tab that was never closed.
  await older.evaluate(async ({ idea, wav }) => {
    const bytes = Uint8Array.from(atob(wav), (c) => c.charCodeAt(0)).buffer;
    const d = await new Promise((res, rej) => {
      const q = indexedDB.open('song-catcher', 1);
      q.onupgradeneeded = () => { const d = q.result; d.createObjectStore('ideas', { keyPath: 'id' }); d.createObjectStore('audio'); d.createObjectStore('chunks'); d.createObjectStore('sessions', { keyPath: 'id' }); };
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
    const t = d.transaction(['ideas', 'audio', 'chunks', 'sessions'], 'readwrite');
    t.objectStore('ideas').put(idea);
    t.objectStore('audio').put({ buf: bytes, mime: 'audio/wav', name: 'mary.wav' }, idea.id);
    t.objectStore('sessions').put({ id: 'sess_old', startedAt: Date.now() - 3600e3, sampleRate: 16000, title: 'Unfinished from before' });
    const pcm = new Int16Array(16000); for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(8000 * Math.sin(2 * Math.PI * 220 * i / 16000));
    t.objectStore('chunks').put(pcm.buffer, 'sess_old|000000');
    await new Promise((r) => { t.oncomplete = r; });
    window.__db = d;
  }, { idea: oldIdea, wav: maryBuf.toString('base64') });
  let page = watch(await context.newPage());
  await page.goto(URL);
  await page.waitForFunction(() => /older version is still open in another tab/.test(document.querySelector('#notice').textContent), null, { timeout: 10000 });
  ok(true, 'With an older version still open in another tab, the upgrade waits and says why: "' + (await noticeText(page)).slice(0, 80) + '…"');
  ok(!(await page.evaluate(() => !!SCCore.db)), 'Nothing is opened or changed while it waits');
  await older.evaluate(() => window.__db.close());
  await booted(page);
  ok(/The update finished/.test(await noticeText(page)), 'Once the other tab lets go, Song Catcher carries on by itself and says so');
  let info = await idb(page, async (d, a, all, get) => { const au = await get('audio', 'idea_old1'); return { version: d.version, stores: [...d.objectStoreNames].sort(), idea: await get('ideas', 'idea_old1'), audioCrc: au && SC.crc32(new Uint8Array(au.buf)), sessions: (await all('sessions')).length, chunks: (await all('chunks')).length }; });
  ok(info.version === 2 && ['files', 'settings', 'setlists', 'songs'].every((s) => info.stores.includes(s)), `The library is upgraded to version 2 with the new stores (${info.stores.join(', ')})`);
  ok(JSON.stringify(info.idea.notes) === JSON.stringify(oldIdea.notes) && JSON.stringify(info.idea.cleared) === JSON.stringify(oldIdea.cleared) && info.idea.octaveMode === '1',
    'The corrected idea keeps its notes, protected spans, deleted-note record and octave setting exactly');
  ok(info.audioCrc === maryCrc && info.idea.audioCrc === maryCrc, 'Its recording is byte for byte the same');
  ok(info.sessions === 1 && info.chunks === 1 && /unfinished recording/.test(await page.textContent('#recovery')), 'The unfinished recording is still there and offered for recovery');
  ok((await page.$$('#ideaList li')).length === 1, 'The idea is listed on the Capture screen');
  errorsOk(page, 'upgrade');
  await context.close();

  /* ------------------------------------------------------------ */
  section('2. One song from a captured idea to the stage, with a frozen show');
  let p;
  ({ context, page: p } = await openApp(browser));
  const ctxP = context;
  await p.setInputFiles('#fileAudio', MARY);
  await ready(p);
  const ideaId = await p.evaluate(() => SongCatcher.cur.idea.id);
  await p.waitForSelector('#ideaSong button:has-text("Make it a song")');
  await p.click('#ideaSong button:has-text("Make it a song")');
  await p.waitForFunction(() => SCCore.view === 'write');
  ok((await p.$$('#wRecordings li[data-idea]')).length === 1, 'Make it a song: a new song opens in Write with the recording attached');
  await p.fill('#wTitle', 'Lantern Song (test)');
  await p.fill('#wDraft', DRAFT1);
  await p.waitForTimeout(300);
  ok(JSON.stringify(await chords(p, '#wPreview')) === JSON.stringify(['A', 'D', 'E', 'A', 'D', 'D', 'A']), 'The preview puts each chord over its words, exactly as written');
  ok(JSON.stringify(await p.$$eval('#wPreview .ch-section, #wPreview .ch-comment', (a) => a.map((x) => x.textContent))) === JSON.stringify(['Verse 1', 'Chorus']), 'Section labels are kept (Verse 1, Chorus)');
  // key: ask for a suggestion, then set it by hand
  await p.click('#wArrangements button:has-text("Suggest from recordings")');
  await p.waitForFunction(() => document.querySelector('#modal').open);
  const sugTitle = await p.textContent('#mdTitle'), sugBody = await modalBody(p);
  ok(/Key suggestions|No suggestion/.test(sugTitle), `A key can be suggested from the attached recording's notes (${sugTitle}: ${sugBody.slice(0, 70)}…)`);
  await p.click('#mdButtons button:last-child');
  await p.selectOption('#wArrangements select[aria-label="Sounding key"]', 'A');
  await p.selectOption('#wArrangements select[aria-label="Capo"]', '2');
  await p.selectOption('#wArrangements select[aria-label="Chords in the chart are"]', 'sounding');
  ok(/Sounds in A; with capo 2 you play G shapes/.test(await p.textContent('#wArrangements')), 'Key A with capo 2: "you play G shapes"');
  await p.click('#wArrangements button:has-text("Suggest"):not(:has-text("recordings"))');
  await modalPick(p, /Harmonica/, 'button:has-text("D harp, 2nd position")');
  ok(await p.$eval('#wArrangements input[aria-label="Harmonica key"]', (e) => e.value) === 'D' && /suggested by the app/.test(await p.textContent('#wArrangements')), 'Harmonica for A: D harp, 2nd position, marked "suggested by the app"');
  await p.fill('#wWriterName', 'Test Writer');
  await p.click('#wAddWriter');
  await p.click('details.private summary');
  await p.fill('#wPrivate', 'SECRET source interview: never shown');
  await setField(p, '#wLength', '3:00');
  await setField(p, '#wTempo', '96');
  await p.click('#wSaveVersion');
  await modalPick(p, /Save as a version/, 'button[data-value="true"]');
  await modalPick(p, /Use it for performance/, 'button[data-value="true"]');
  await songSaved(p);
  ok(/Performance version: “Version 1”/.test(await p.textContent('#wPerfVersion')), 'Saved as "Version 1" and chosen as the performance version');
  await p.setInputFiles('#wFile', ICON);
  await p.waitForSelector('#wFiles li[data-file]');
  await p.click('#wFiles button:has-text("Show when performing")');
  await p.waitForSelector('#wFiles .badge:has-text("shown when performing")');
  await songSaved(p);
  const song1 = await idb(p, async (d, a, all) => (await all('songs'))[0]);
  const file1 = await idb(p, async (d, a, all) => { const f = (await all('files'))[0]; return { id: f.id, crc: f.crc, bytes: SC.crc32(new Uint8Array(f.buf)) }; });
  ok(song1.recordingIds[0] === ideaId && song1.performAttachmentIds[0] === file1.id && file1.crc === iconCrc && file1.bytes === iconCrc, 'The song keeps its recording link and the attachment exactly as added');
  ok(song1.arrangements[0].key === 'A' && song1.arrangements[0].capo === 2 && song1.songwriters[0].name === 'Test Writer' && song1.songwriters[0].status === 'entered' && song1.durationSec === 180 && song1.tempo === 96, 'Key, capo, songwriter (entered by you), length and tempo are saved');
  // layout dialog and printing
  await p.click('#wLayout');
  await p.waitForFunction(() => document.querySelector('#modal').open);
  ok(/Provisional layout: not yet approved by Jason/.test(await modalBody(p)), 'The chart layout says it is provisional until Jason approves it');
  await p.click('#mdButtons button[data-value="false"]');
  await p.click('#wPrint');
  const printed = await p.evaluate(() => ({ n: window.__prints, pages: document.querySelectorAll('#printArea .print-page').length, text: document.querySelector('#printArea').textContent }));
  ok(printed.n === 1 && printed.pages === 1 && /G shapes/.test(printed.text) && !/SECRET/.test(printed.text), 'Print the chart: one page with the setup line, and no private notes');
  // a second song, deliberately without a performance version
  await tab(p, 'songs');
  await p.click('#newSong');
  await p.waitForFunction(() => SCCore.view === 'write');
  await p.fill('#wTitle', 'Second Song (no version)');
  await p.fill('#wDraft', '[G]Just a draft line');
  await songSaved(p);
  // search
  await tab(p, 'songs');
  const search = async (q) => { await p.fill('#songSearch', q); await p.waitForTimeout(350); return p.$$eval('#songList button[data-song] .t', (a) => a.map((x) => x.textContent)); };
  let found = await search('lanterns glow');
  ok(found.length === 1 && found[0] === 'Lantern Song (test)' && /found in lyrics/.test(await p.textContent('#songList')), 'Search finds a song by a lyric phrase');
  found = await search('test writer');
  ok(found.length === 1 && found[0] === 'Lantern Song (test)', 'Search finds a song by songwriter');
  found = await search('SECRET');
  ok(found.length === 0, 'Private notes are never searched');
  await search('');

  // setlist
  await tab(p, 'perform');
  await p.click('#newSetlist');
  await p.fill('#sName', 'Test Show');
  await p.fill('#sVenue', 'The Test Hall');
  await p.fill('#sAddSearch', 'drifting slow');
  await p.click('#sAddResults button:has-text("Lantern Song")');
  await p.fill('#sAddSearch', 'second song');
  await p.click('#sAddResults button:has-text("Second Song")');
  await p.waitForFunction(() => document.querySelectorAll('#sItems li').length === 2);
  await setField(p, '#sItems li:first-child input[aria-label="Introduction seconds"]', '15');
  await p.waitForTimeout(400);
  let dur = await p.textContent('#sDuration');
  ok(/About 7:05 with 2 songs, introductions \(0:15\) and pauses \(0:20\)/.test(dur) && /1 song has no length yet/.test(dur), 'Setlist length counts songs, introductions and pauses, and says which length is estimated: "' + dur.split('.')[0] + '."');
  ok(/no performance version chosen/.test(await p.textContent('#sItems li:nth-child(2)')), 'The song without a performance version is flagged');
  await p.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 10000 });
  await p.click('#sPrepare');
  await p.waitForSelector('#sChecks .check-list li');
  let checks = await p.$$eval('#sChecks .check-list li', (a) => a.map((x) => x.className + ' ' + x.textContent));
  ok(checks.some((c) => /^ok .*saved on this device and opens without a connection/.test(c)), 'Prepare: Song Catcher itself is confirmed saved for use without a connection');
  ok(checks.some((c) => /^info .*“Second Song \(no version\)” has no performance version chosen, so its writing draft as it is now is in the show/.test(c)), 'Prepare: the song without a performance version is named, and its writing draft is frozen into the show instead');
  ok(checks.some((c) => /^ok .*1 attachment shown on stage is on this device and intact/.test(c)), 'Prepare: the stage attachment is checked byte for byte');
  ok(checks.some((c) => /screen on/.test(c)), 'Prepare: says whether this browser can keep the screen on');
  // later writing must not change the prepared show
  await openSongByTitle(p, 'Lantern Song (test)');
  await p.fill('#wDraft', DRAFT2);
  await p.click('#wSaveVersion');
  await modalPick(p, /Save as a version/, 'button[data-value="true"]');
  await p.click('#wVersions button:has-text("Use for performance")');
  await songSaved(p);
  ok(/Performance version: “Version 2”/.test(await p.textContent('#wPerfVersion')), 'A later edit is saved as Version 2 and chosen for performance');
  await tab(p, 'perform');
  await p.waitForSelector('#sItems li');
  // the list on screen is from before Write was opened until the Perform screen has redrawn it
  await p.waitForFunction(() => /changed since the show was prepared/.test(document.querySelector('#sItems li:first-child').textContent), null, { timeout: 5000 }).catch(() => {});
  ok(/changed since the show was prepared/.test(await p.textContent('#sItems li:first-child')), 'The setlist flags the song as changed since the show was prepared');
  // performance mode
  await p.click('#sStart');
  await p.waitForFunction(() => SCCore.view === 'stage');
  const stage = async () => p.evaluate(() => ({ song: document.querySelector('#stSong').textContent, pos: document.querySelector('#stPos').textContent, setup: document.querySelector('#stSetup').textContent, notice: document.querySelector('#stNotice').hidden ? '' : document.querySelector('#stNotice').textContent, text: document.querySelector('#stChart').textContent, all: document.querySelector('#stage').textContent }));
  let st = await stage();
  ok(st.song === 'Lantern Song (test)' && st.pos === '1 / 2', 'Stage: first song, "1 / 2"');
  ok(/Key A/.test(st.setup) && /Capo 2 \(G shapes\)/.test(st.setup) && /Standard/.test(st.setup) && /Harmonica D 2nd pos\./.test(st.setup), `Stage: key, capo, tuning and harmonica shown: "${st.setup}"`);
  ok(/Paper boats are/.test(st.text) && !/Paper lanterns/.test(st.text) && /changed since the show was prepared; the prepared version is shown/.test(st.notice), 'Stage: the prepared Version 1 is shown, with a note that the song has changed since');
  ok(JSON.stringify(await chords(p, '#stChart')) === JSON.stringify(['G', 'C', 'D', 'G', 'C', 'C', 'G']), 'Stage: chords shown as the shapes played with capo 2 (A D E → G C D)');
  ok(await p.$eval('#stChart img.stage-image', (i) => i.complete && i.naturalWidth === 192), 'Stage: the attached picture is shown');
  ok((await p.$$('#stage textarea, #stage [contenteditable], #stage select')).length === 0 && (await p.$$('#stage input:not(#stFindInput)')).length === 0 && await p.isHidden('#nav'), 'Stage: nothing can be edited, and the menu is out of the way');
  ok(!/SECRET/.test(st.all), 'Stage: private notes are not shown');
  const wakeOk = await p.evaluate(() => SCPerform.wakeHeld) || /cannot keep the screen on/.test(st.notice);
  ok(wakeOk, 'Stage: the screen is kept on, or the stage says plainly that it cannot be');
  const size0 = await p.evaluate(() => SCPerform.perf.size);
  await p.click('#stBigger');
  await p.waitForFunction((n) => SCPerform.perf.size === n && document.querySelector('#stChart').style.getPropertyValue('--chart-size') === n + 'px', size0 + 2, { timeout: 3000 }).catch(() => {});
  ok(await p.evaluate(() => SCPerform.perf.size) === size0 + 2 && await p.$eval('#stChart', (e) => e.style.getPropertyValue('--chart-size')) === (size0 + 2) + 'px', 'A+ makes the words bigger');
  ok(/Second Song/.test(await p.textContent('#stNext')), 'The Next button names the next song');
  await p.click('#stNext');
  await p.waitForFunction(() => document.querySelector('#stPos').textContent === '2 / 2', null, { timeout: 3000 }).catch(() => {});
  st = await stage();
  ok(st.pos === '2 / 2' && st.song === 'Second Song (no version)' && /Just a draft line/.test(st.text) && /writing draft as it was when the show was prepared/.test(st.notice), 'Next: song 2 of 2, showing its frozen writing draft and saying so (not a blank page)');
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => document.querySelector('#stPos').textContent === '1 / 2');
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => document.querySelector('#stPos').textContent === '2 / 2');
  ok(true, 'Arrow keys (and page-turner pedals that send them) move between songs');
  await p.click('#stFind');
  await p.fill('#stFindInput', 'lantern');
  await p.click('#stFindResults button:has-text("Lantern Song")');
  await p.waitForFunction(() => document.querySelector('#stPos').textContent === '1 / 2', null, { timeout: 3000 }).catch(() => {});
  ok(await p.textContent('#stPos') === '1 / 2' && await p.isHidden('#stFindBox'), 'Find: typing part of a title jumps straight to that song');
  // scrolling, with an obvious pause (on song 1, after Find)
  for (let i = 0; i < 20; i++) await p.click('#stBigger');
  await p.click('#stScroll');
  ok(await p.textContent('#stScroll') === 'Pause', 'Scroll starts, and the button becomes Pause');
  await p.waitForTimeout(700);
  const scrolled = await p.$eval('#stChart', (e) => e.scrollTop);
  await p.dispatchEvent('#stChart', 'pointerdown');
  ok(scrolled > 0 && await p.textContent('#stScroll') === 'Scroll', `It scrolls (${scrolled} px so far) and touching the words pauses it`);
  await p.screenshot({ path: OUT + '/stage.png' });
  // closing and reopening in the middle of the show
  await p.click('#stNext');
  await p.waitForFunction(() => document.querySelector('#stPos').textContent === '2 / 2');
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'stage', null, { timeout: 15000 });
  st = await stage();
  ok(st.pos === '2 / 2' && /Returned to your performance where you left it/.test(st.notice), 'Reopening during a show goes straight back to the same song, and says so');
  // an update arriving during the show waits
  await p.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')));
  await p.waitForTimeout(200);
  ok(await p.evaluate(() => SCCore.updateReady) && await p.isHidden('#update'), 'A new version arriving during the show is not offered until the show ends');
  await p.click('#stExit');
  await modalPick(p, /Leave the performance/, 'button[data-value="log"]');
  await p.waitForFunction(() => SCCore.view === 'perform');
  ok(await p.isVisible('#update'), 'After leaving the stage, the new version is offered');
  const hist = await idb(p, async (d, a, all) => (await all('songs')).map((s) => s.history.filter((h) => h.kind === 'performance').map((h) => h.text)));
  ok(hist.every((h) => h.length === 1 && /Performed in “Test Show” at The Test Hall/.test(h[0])), 'Leave and log the show: each song’s history records the performance');
  ok(await idb(p, async (d, a, all, get) => !(await get('settings', 'performance'))), 'The show in progress is no longer remembered once it has ended');
  // songbook
  await p.click('#sPrint');
  await p.waitForFunction(() => document.querySelectorAll('#printArea .print-page').length === 2, null, { timeout: 3000 }).catch(() => {});
  ok(await p.evaluate(() => document.querySelectorAll('#printArea .print-page').length) === 2 && !/SECRET/.test(await p.textContent('#printArea')), 'Print songbook: one page per song, no private notes');
  errorsOk(p, 'song to stage');

  /* ------------------------------------------------------------ */
  section('3. A backup keeps every song, link, attachment and show');
  await tab(p, 'capture');
  const backup = await grab(p, () => p.click('#btnBackup'), 'backup.json');
  const B = JSON.parse(fs.readFileSync(backup, 'utf8'));
  ok(B.version === 2 && B.kind === 'backup' && B.items.length === 1 && B.songs.length === 2 && B.setlists.length === 1 && B.files.length === 1, `The backup holds 1 idea, 2 songs, 1 setlist and 1 attachment (version ${B.version})`);
  ok(B.setlists[0].snapshot && B.setlists[0].snapshot.items.length === 2 && /Paper boats/.test(B.setlists[0].snapshot.items[0].text), 'The setlist goes with its frozen show');
  ok(/Backup download requested/.test(await noticeText(p)), 'The message says "download requested", not "saved"');
  await p.setInputFiles('#fileCheck', backup);
  let t = await waitNotice(p, /Checked/);
  ok(/1 idea matches exactly/.test(t) && /2 songs match exactly/.test(t) && /1 attachment of 1 matches/.test(t) && /1 setlist of 1 matches exactly/.test(t), 'Check a saved file: the idea, both songs, the attachment and the setlist match');
  await tab(p, 'songs');
  ok((await p.$$eval('#songList .badge', (a) => a.map((x) => x.textContent))).every((x) => x === 'Copy checked'), 'Both songs now show "Copy checked"');
  // restore into an empty library
  let { context: ctxQ, page: q } = await openApp(browser);
  await q.setInputFiles('#fileRestore', backup);
  t = await waitNotice(q, /Restore finished/);
  ok(/1 idea restored/.test(t) && /2 songs restored as song records, checked after saving/.test(t) && /1 attachment restored byte for byte/.test(t) && /1 setlist restored/.test(t), 'Restored into an empty library: "' + t.slice(0, 110) + '…"');
  ok(await q.evaluate(() => SCCore.view === 'songs') && (await q.$$('#songList button[data-song]')).length === 2, 'After restoring, the Songs screen lists both songs');
  const linkInfo = (pg) => idb(pg, async (d, a, all, get) => {
    const songs = await all('songs'), s = songs.find((x) => x.title === 'Lantern Song (test)');
    const idea = await get('ideas', s.recordingIds[0]), au = await get('audio', s.recordingIds[0]), f = await get('files', s.performAttachmentIds[0]);
    const sets = await all('setlists');
    return { songs: songs.length, ideaCrc: idea && idea.audioCrc, audioCrc: au && SC.crc32(new Uint8Array(au.buf)), fileCrc: f && SC.crc32(new Uint8Array(f.buf)), fileName: f && f.name,
      setOk: sets.length === 1 && sets[0].items.every((it) => songs.some((x) => x.id === it.songId)), snap: !!(sets[0] && sets[0].snapshot), priv: s.privateNotes, versions: s.versions.length, perf: s.versions.find((v) => v.id === s.performVersionId).label };
  });
  info = await linkInfo(q);
  ok(info.ideaCrc === maryCrc && info.audioCrc === maryCrc, 'The song still links to its recording, byte for byte');
  ok(info.fileCrc === iconCrc && info.fileName === 'icon-192.png', 'The attachment is back, byte for byte, still linked to the song');
  ok(info.setOk && info.snap, 'The setlist points to the restored songs and keeps its frozen show');
  ok(info.versions === 2 && info.perf === 'Version 2' && /SECRET/.test(info.priv), 'Versions, the performance choice and private notes come back with the song');
  // perform the restored show
  await tab(q, 'perform');
  await q.click('#setlistList button[data-set]');
  await q.click('#sStart');
  await q.waitForFunction(() => SCCore.view === 'stage');
  ok(/Paper boats are/.test(await q.textContent('#stChart')) && JSON.stringify(await chords(q, '#stChart')) === JSON.stringify(['G', 'C', 'D', 'G', 'C', 'C', 'G']) && await q.$eval('#stChart img.stage-image', (i) => i.complete && i.naturalWidth === 192),
    'The restored show performs exactly as prepared (Version 1, G shapes, picture)');
  await q.click('#stExit');
  await modalPick(q, /Leave the performance/, 'button[data-value="leave"]');
  await q.waitForFunction(() => SCCore.view === 'perform');
  // the same backup again: nothing doubled
  await tab(q, 'capture');
  await q.setInputFiles('#fileRestore', backup);
  t = await waitNotice(q, /Nothing new to restore/);
  ok(/2 songs already here and identical/.test(t) && /1 setlist already here and identical/.test(t) && (await linkInfo(q)).songs === 2, 'Restoring the same backup again changes nothing and doubles nothing');
  // a song changed here is never overwritten by an older copy
  await openSongByTitle(q, 'Lantern Song (test)');
  await q.fill('#wTitle', 'Lantern Song (renamed here)');
  await songSaved(q);
  await tab(q, 'capture');
  await q.setInputFiles('#fileRestore', backup);
  t = await waitNotice(q, /Restore finished/);
  const titles = await idb(q, async (d, a, all) => (await all('songs')).map((s) => s.title).sort());
  ok(/1 song added as separate “restored copy”/.test(t) && titles.length === 3 && titles.includes('Lantern Song (renamed here)') && titles.includes('Lantern Song (test) (restored copy)'), 'A song changed here is kept; the backup’s version is added beside it as a “restored copy”');
  errorsOk(q, 'restore');
  await ctxQ.close();

  // one song as its own file
  await openSongByTitle(p, 'Lantern Song (test)');
  const copy = await grab(p, async () => { await p.click('#wCopy'); await modalPick(p, /Include the private notes/, 'button[data-value="keep"]'); }, 'song-copy.json');
  const S = JSON.parse(fs.readFileSync(copy, 'utf8'));
  ok(S.kind === 'song' && S.songs.length === 1 && S.items.length === 1 && S.files.length === 1 && S.setlists.length === 0 && /SECRET/.test(S.songs[0].privateNotes), 'Download a song copy (for me): one song with its own recording, attachment and private notes, nothing else');
  const shared = await grab(p, async () => { await p.click('#wCopy'); await modalPick(p, /Include the private notes/, 'button[data-value="omit"]'); });
  const SH = JSON.parse(fs.readFileSync(shared, 'utf8'));
  ok(/to share/.test(path.basename(shared)) && SH.privateOmitted === true && SH.songs[0].privateNotes === '' && !fs.readFileSync(shared, 'utf8').includes('SECRET') && /without its private notes/.test(await noticeText(p)), 'A song copy to share leaves the private notes out entirely: "' + path.basename(shared) + '"');
  await tab(p, 'capture');
  await p.setInputFiles('#fileCheck', shared);
  t = await waitNotice(p, /Checked/);
  ok(/made for sharing, without private notes, so it is not counted as a full copy/.test(t), 'Checking the shared copy says it is not a full copy of the song');
  await openSongByTitle(p, 'Lantern Song (test)');
  await p.waitForTimeout(300);
  ok(/confirmed it holds this song exactly as it is now/.test(await p.textContent('#wStatus')), 'A song with a checked copy keeps saying so after another download is requested');
  let { context: ctxR, page: r } = await openApp(browser);
  await r.setInputFiles('#fileRestore', copy);
  t = await waitNotice(r, /Restore finished/);
  await openSongByTitle(r, 'Lantern Song (test)');
  ok((await r.$$('#wRecordings li[data-idea]')).length === 1 && (await r.$$('#wFiles li[data-file]')).length === 1, 'The song copy opens on another device with its recording and attachment');
  errorsOk(p, 'song copy');
  // nothing can be sent to an outside service: the browser itself refuses
  const outside = await p.evaluate(() => new Promise((res) => {
    let violation = '';
    document.addEventListener('securitypolicyviolation', (e) => { violation = e.violatedDirective; }, { once: true });
    fetch('https://example.com/collect', { method: 'POST', body: 'test' }).then(() => res('sent'), () => setTimeout(() => res(violation ? 'refused: ' + violation : 'failed'), 100));
  }));
  ok(/^refused: connect-src/.test(outside), `Sending anything to an outside address is refused by the browser (${outside})`);

  /* ------------------------------------------------------------ */
  section('4. Importing a song list (a fictional sample, not Jason’s catalog)');
  await tab(r, 'songs');
  await r.setInputFiles('#fileSongList', LIST);
  await r.waitForSelector('#importPanel:not([hidden]) #importSummary');
  let sum = await r.textContent('#importSummary');
  ok(/Column names found in row 2/.test(await r.textContent('#importPanel')), 'The note line above the column names is skipped (names found in row 2)');
  ok(/5 new/.test(sum) && /1 repeated in this file/.test(sum) && /values? not understood/.test(sum), 'Preview before anything is imported: "' + sum.trim() + '"');
  ok((await idb(r, async (d, a, all) => (await all('songs')).length)) === 1, 'Nothing is imported until Import is chosen');
  ok(await r.textContent('#importGo') === 'Import: add 5 songs', 'The repeated row is skipped by default');
  await r.click('#importGo');
  t = await waitNotice(r, /Song list imported/);
  ok(/5 songs added/.test(t) && /Nothing already in your library was overwritten/.test(t), 'Imported: "' + t.slice(0, 90) + '…"');
  info = await idb(r, async (d, a, all) => {
    const songs = await all('songs'), files = await all('files');
    const river = songs.find((s) => s.title === 'River of Paper Boats'), odd = songs.find((s) => s.title === 'Unknown Length Tune'), cover = songs.find((s) => s.title === 'The Borrowed Coat');
    const src = files.find((f) => f.role === 'import-source');
    return { n: songs.length, river: { writers: river.songwriters, key: river.arrangements[0].key, keyStatus: river.arrangements[0].keyStatus, capo: river.arrangements[0].capo, harp: river.arrangements[0].harmonicaKey, dur: river.durationSec, priv: river.privateNotes, raw: river.source.raw },
      odd: { dur: odd.durationSec, key: odd.arrangements[0].key, raw: odd.source.raw }, cover: { auth: cover.authorship, artist: cover.artist, writer: cover.songwriters[0] && cover.songwriters[0].name },
      srcCrc: src && SC.crc32(new Uint8Array(src.buf)), srcFile: src && src.name, rowFile: river.source.fileId === (src && src.id) };
  });
  ok(info.n === 6, 'Six songs in the library now (one from before, five imported)');
  ok(info.river.writers[0].name === 'Sample Writer' && info.river.writers[0].status === 'imported' && info.river.key === 'G' && info.river.keyStatus === 'imported' && info.river.capo === 2 && info.river.harp === 'C' && info.river.dur === 225,
    'Fields are mapped: songwriter (marked "from your song list"), key, capo, harmonica, length');
  ok(info.cover.auth === 'cover' && info.cover.artist === 'The Placeholder Band' && info.cover.writer === 'Imaginary Composer', 'A cover keeps its songwriter separate from the recording artist');
  ok(info.odd.dur == null && !info.odd.key && /about four minutes/.test(JSON.stringify(info.odd.raw)), 'Values that are not understood are left empty, and the original row is kept with the song');
  ok(/Opener, slow start/.test(info.river.priv), 'Notes from the list go into private notes');
  ok(info.srcCrc === crcOf(fs.readFileSync(LIST)) && info.rowFile, 'The song list itself is kept unchanged, and each song records which file and row it came from');
  await r.setInputFiles('#fileSongList', LIST);
  await r.waitForSelector('#importPanel:not([hidden]) #importSummary');
  sum = await r.textContent('#importSummary');
  ok(/5 already in your library/.test(sum) && await r.$eval('#importGo', (b) => b.disabled) && /add 0 songs/.test(await r.textContent('#importGo')), 'Importing the same list again finds all five already in the library and adds nothing by default');
  await r.click('#importPanel button:has-text("Cancel")');
  await openSongByTitle(r, 'River of Paper Boats');
  ok(/from your song list/.test(await r.textContent('#wWriters')), 'In Write, the imported credit says "from your song list"');
  await r.click('#wWriters button:has-text("Confirm")');
  await songSaved(r);
  ok(/confirmed by you/.test(await r.textContent('#wWriters')), 'Confirm turns it into "confirmed by you"');
  errorsOk(r, 'import');
  await ctxR.close();
  await ctxP.close();

  /* ------------------------------------------------------------ */
  section('5. Backups and unfinished or rescued recordings');
  ({ context, page: p } = await openApp(browser));
  await p.setInputFiles('#fileAudio', MARY);
  await ready(p);
  await idb(p, async (d) => {
    const t = d.transaction(['sessions', 'chunks'], 'readwrite');
    t.objectStore('sessions').put({ id: 'sess_x', startedAt: Date.now() - 600e3, sampleRate: 16000, title: 'Crashed take' });
    const pcm = new Int16Array(8000); for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(6000 * Math.sin(2 * Math.PI * 330 * i / 16000));
    t.objectStore('chunks').put(pcm.buffer, 'sess_x|000000');
    await new Promise((r) => { t.oncomplete = r; });
  });
  await tab(p, 'capture');
  p.dialogMode = 'dismiss';
  let bk = JSON.parse(fs.readFileSync(await grab(p, () => p.click('#btnBackup'), 'backup-unfinished.json'), 'utf8'));
  t = await noticeText(p);
  ok(p.dialogs.some((x) => /unfinished recording is waiting to be recovered/.test(x)), 'The backup first offers to recover the unfinished recording');
  ok(bk.items.length === 1 && bk.excluded.unfinished.length === 1 && /Not included: 1 unfinished recording/.test(t), 'Declined: the backup and the message both name the unfinished recording as not included');
  p.dialogMode = 'accept'; p.dialogs = [];
  bk = JSON.parse(fs.readFileSync(await grab(p, () => p.click('#btnBackup'), 'backup-recovered.json'), 'utf8'));
  ok(bk.items.length === 2 && bk.excluded.unfinished.length === 0 && !/Not included/.test(await noticeText(p)) && (await idb(p, async (d, a, all) => (await all('sessions')).length)) === 0, 'Accepted: it is recovered first and included in the backup');
  // a recording that could not be stored at all, held in the red rescue panel
  await p.click('#btnRecord');
  await p.waitForTimeout(1500);
  await p.evaluate(() => { window.__fail.chunks = true; window.__fail.audio = true; window.__fail.ideas = true; });
  await p.waitForSelector('#rescue:not([hidden])', { timeout: 10000 });
  await p.evaluate(() => (window.__fail = {}));
  await tab(p, 'capture');
  ok(await p.isHidden('#recovery'), 'The partly stored copy of the rescued recording is not offered for recovery while the full one is held');
  p.dialogs = [];
  bk = JSON.parse(fs.readFileSync(await grab(p, () => p.click('#btnBackup'), 'backup-rescued.json'), 'utf8'));
  const rescue = await p.evaluate(() => ({ crc: SongCatcher.rescues[0].crc, n: SongCatcher.rescues.length }));
  const rItem = bk.items.find((x) => x.rescued);
  ok(rItem && rItem.audio.crc === rescue.crc && bk.items.length === 3 && p.dialogs.length === 0, 'The backup includes the rescued recording in full (and does not offer to recover its partial copy)');
  ok(/1 rescued recording held only in this page/.test(await noticeText(p)) && await p.isVisible('#rescue'), 'The message says so, and the red panel stays until it is dealt with there');
  const rescuedFile = path.join(OUT, 'backup-rescued.json');
  errorsOk(p, 'unfinished and rescued');
  await context.close();
  ({ context, page: p } = await openApp(browser));
  await p.setInputFiles('#fileRestore', rescuedFile);
  t = await waitNotice(p, /Restore finished/);
  const restoredIdeas = await idb(p, async (d, a, all) => (await all('ideas')).map((i) => i.title));
  ok(/3 ideas restored/.test(t) && restoredIdeas.some((x) => /\(rescued\)$/.test(x)), 'Restoring that backup brings the rescued recording back as an idea');
  await context.close();
  await browser.close();

  /* ------------------------------------------------------------ */
  section('6. Tuner with a known tone (fake microphone playing a steady A2, 110 Hz)');
  const tuneWith = async (wav) => {
    const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + wav, '--autoplay-policy=no-user-gesture-required'] });
    const o = await openApp(b);
    o.browser = b;
    return o;
  };
  const reading = (pg) => pg.evaluate(() => ({ note: document.querySelector('#tNote').textContent, cents: document.querySelector('#tCents').textContent, hint: document.querySelector('#tHint').textContent, inTune: document.querySelector('#tDisplay').classList.contains('in-tune') }));
  const micOff = (pg) => pg.evaluate(() => window.__streams.length > 0 && window.__streams.every((s) => s.getTracks().every((t) => t.readyState === 'ended')));
  let tb = await tuneWith(A110);
  p = tb.page;
  await tab(p, 'tuner');
  await p.click('#mStart');
  ok(await p.evaluate(() => SCPerform.metronomeOn), 'The metronome runs');
  await p.click('#tStart');
  ok(!(await p.evaluate(() => SCPerform.metronomeOn)), 'Starting the tuner stops the metronome (one thing uses the sound at a time)');
  await p.waitForFunction(() => document.querySelector('#tDisplay').classList.contains('in-tune'), null, { timeout: 8000 }).catch(() => {});
  let rd = await reading(p);
  ok(rd.note === 'A2' && rd.inTune && rd.hint === 'In tune' && /^[±+−]\d cents$/.test(rd.cents) && Math.abs(parseInt(rd.cents.replace(/[^\d]/g, ''), 10)) <= 3, `110 Hz reads A2, in tune (${rd.cents})`);
  await p.click('#tStrings button:has-text("E2")');
  await p.waitForFunction(() => /Much too high/.test(document.querySelector('#tHint').textContent), null, { timeout: 5000 }).catch(() => {});
  rd = await reading(p);
  ok(/Much too high: tune down \(or is it another string\?\)/.test(rd.hint) && !rd.inTune, `Tuning the low E string while A sounds: "${rd.hint}"`);
  await p.click('#tStrings button:has-text("A2")');
  await p.waitForFunction(() => document.querySelector('#tDisplay').classList.contains('in-tune'), null, { timeout: 5000 }).catch(() => {});
  ok((await reading(p)).inTune, 'Choosing the A string: in tune');
  await p.click('#tStop');
  ok(await micOff(p) && !(await p.evaluate(() => SCPerform.tuner.on)) && (await reading(p)).note === '–', 'Stop lets go of the microphone completely');
  await p.click('#tStart');
  await p.waitForFunction(() => SCPerform.tuner.on);
  await tab(p, 'songs');
  ok(await micOff(p) && !(await p.evaluate(() => SCPerform.tuner.on)), 'Leaving the Tuner screen lets go of the microphone');
  errorsOk(p, 'tuner');
  await tb.browser.close();
  tb = await tuneWith(A110SHARP);
  p = tb.page;
  await tab(p, 'tuner');
  await p.click('#tStart');
  await p.waitForFunction(() => /cents/.test(document.querySelector('#tCents').textContent), null, { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(800);
  rd = await reading(p);
  const c = parseInt(rd.cents.replace(/[^\d]/g, ''), 10);
  ok(rd.note === 'A2' && /^\+/.test(rd.cents) && Math.abs(c - 15) <= 2 && !rd.inTune && rd.hint === 'Too high: tune down', `15 cents sharp reads "${rd.cents}", "${rd.hint}"`);
  await p.click('#tStop');
  errorsOk(p, 'tuner sharp');
  await tb.browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
