// Song Catcher release workflow, end to end, in one library and then a separate empty one:
// record -> correct -> reopen -> song with chart, arrangement, picture and the recording ->
// prepare a setlist -> reopen with no connection at all -> perform -> backup -> check ->
// restore into an empty library -> everything is the same there, and the original is untouched.
// Runs its own small server on port 8776. (Chromium with a fake microphone, not Safari.)
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const SC = require('../song-catcher/detect.js');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-workflow');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8776, URL = `http://localhost:${PORT}/`;
const MARY = path.join(__dirname, 'mary.wav');
const ICON = path.join(ROOT, 'icon-192.png');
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
const INIT = () => {
  window.__streams = [];
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => { const s = await gum(c); window.__streams.push(s); return s; };
};
async function openApp(browser) {
  const context = await browser.newContext({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 1200, height: 900 } });
  await context.addInitScript(INIT);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(URL);
  await page.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  return { context, page };
}
const booted = (p) => p.waitForFunction(() => window.SCCore && SCCore.db && SCCore.view, null, { timeout: 20000 });
const noticeText = async (p) => (await p.textContent('#notice')).replace(/OK$/, '').trim();
async function waitNotice(p, re) { await p.waitForFunction((s) => new RegExp(s).test(document.querySelector('#notice').textContent), re.source, { timeout: 20000 }); return noticeText(p); }
const ready = (p) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 20000 });
const tab = async (p, t) => { await p.click(`#nav [data-tab="${t}"]`); await p.waitForFunction((t) => SCCore.view === ({ capture: 'home' }[t] || t), t); };
const songSaved = (p) => p.waitForFunction(() => document.querySelector('#wSave').textContent.startsWith('✓'), null, { timeout: 5000 });
async function modalPick(p, titleRe, sel) {
  await p.waitForFunction((s) => { const d = document.querySelector('#modal'); return d.open && new RegExp(s).test(document.querySelector('#mdTitle').textContent); }, titleRe.source, { timeout: 8000 });
  await p.click('#mdButtons ' + sel);
  await p.waitForTimeout(80);
}
// Everything that matters about the library, with recordings and attachments as check values.
const snapshot = (p) => p.evaluate(async () => {
  const S = SCCore.store, ideas = await S.all('ideas'), songs = await S.all('songs'), sets = await S.all('setlists');
  const out = { ideas: [], songs: [], setlists: [] };
  for (const i of ideas) { const a = await S.get('audio', i.id); out.ideas.push({ id: i.id, title: i.title, notes: i.notes.map((n) => [n.start, n.end, n.midi, !!n.edited]), cleared: i.cleared, octave: i.octaveMode, audio: a && SC.crc32(new Uint8Array(a.buf)), audioCrc: i.audioCrc }); }
  for (const s of songs) {
    const files = [];
    for (const id of s.attachmentIds) { const f = await S.get('files', id); files.push(f && { name: f.name, crc: SC.crc32(new Uint8Array(f.buf)) }); }
    out.songs.push({ id: s.id, title: s.title, draft: s.draft, versions: s.versions.map((v) => [v.label, v.text]), perf: s.performVersionId, arr: s.arrangements.map((a) => [a.key, a.capo, a.tuning, a.chordsAre]), recs: s.recordingIds, files, stage: s.performAttachmentIds.length, priv: s.privateNotes });
  }
  for (const l of sets) out.setlists.push({ name: l.name, items: l.items.map((x) => x.songId), snap: l.snapshot && l.snapshot.items.map((x) => [x.songId, x.text, x.attachmentIds.length]) });
  return out;
});

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'],
  });
  let { context, page: p } = await openApp(browser);
  await p.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 }); // the offline copy is in place

  // 1. record, then correct one note
  await p.click('#btnRecord');
  await p.waitForTimeout(3000);
  await p.click('#btnStop');
  await ready(p);
  ok(await p.evaluate(() => window.__streams.length === 1 && window.__streams[0].getTracks().every((t) => t.readyState === 'ended')), 'Recorded with the microphone, which is released after Stop');
  const before = await p.evaluate(() => SongCatcher.cur.idea.notes.map((n) => n.midi));
  await p.evaluate(() => { document.querySelector('.roll-wrap').scrollIntoView({ block: 'center' }); });
  const b = await p.evaluate(() => SongCatcher.noteBox(1));
  await p.mouse.click((b.x0 + b.x1) / 2, b.y);
  await p.click('[data-act="up"]');
  await p.waitForTimeout(600);
  const corrected = await p.evaluate(() => SongCatcher.cur.idea.notes.map((n) => [n.midi, !!n.edited]));
  ok(corrected[1][0] === before[1] + 1 && corrected[1][1], 'A note is corrected (a half step up) and marked as checked by you');
  // 2. reopen
  await p.reload();
  await booted(p);
  await p.click('#ideaList li button');
  await p.waitForSelector('#edit:not([hidden])');
  ok(JSON.stringify(await p.evaluate(() => SongCatcher.cur.idea.notes.map((n) => [n.midi, !!n.edited]))) === JSON.stringify(corrected), 'After closing and reopening, the correction is still there');
  // 3. a song: the recording, a chart, an arrangement with capo, a performance version, a picture for the stage
  await p.click('#ideaSong button:has-text("Make it a song")');
  await p.waitForFunction(() => SCCore.view === 'write');
  await p.fill('#wTitle', 'Workflow Song (test)');
  await p.fill('#wDraft', '{c: Verse}\n[A]Lines for the [D]workflow test\n[E]Second line [A]here');
  await p.selectOption('#wArrangements select[aria-label="Sounding key"]', 'A');
  await p.selectOption('#wArrangements select[aria-label="Capo"]', '2');
  await p.selectOption('#wArrangements select[aria-label="Chords in the chart are"]', 'sounding');
  await p.click('details.private summary');
  await p.fill('#wPrivate', 'PRIVATE workflow note');
  await p.click('#wSaveVersion');
  await modalPick(p, /Save as a version/, 'button[data-value="true"]');
  await modalPick(p, /Use it for performance/, 'button[data-value="true"]');
  await p.setInputFiles('#wFile', ICON);
  await p.waitForSelector('#wFiles li[data-file]');
  await p.click('#wFiles button:has-text("Show when performing")');
  await songSaved(p);
  // 4. a setlist, prepared
  await tab(p, 'perform');
  await p.click('#newSetlist');
  await p.waitForFunction(() => document.querySelectorAll('#setlistList button').length === 1);
  await p.fill('#sName', 'Workflow Show');
  await p.fill('#sAddSearch', 'workflow');
  await p.click('#sAddResults button:has-text("Workflow Song")');
  await p.click('#sPrepare');
  await p.waitForSelector('#sChecks li');
  ok((await p.$$eval('#sChecks li.bad', (a) => a.length)) === 0, 'Prepare for the show: nothing reported as not ready');
  const original = await snapshot(p);
  // 5. no connection at all: reopen and perform
  await context.setOffline(true);
  await p.reload();
  await booted(p);
  await tab(p, 'perform');
  await p.click('#setlistList button[data-set]');
  await p.click('#sStart');
  await p.waitForFunction(() => SCCore.view === 'stage');
  const stage = await p.evaluate(() => ({ chords: [...document.querySelectorAll('#stChart .ch-chord')].map((x) => x.textContent.trim()).filter(Boolean), text: document.querySelector('#stChart').textContent, setup: document.querySelector('#stSetup').textContent, img: (() => { const i = document.querySelector('#stChart img.stage-image'); return !!(i && i.complete && i.naturalWidth === 192); })() }));
  ok(stage.chords.join(' ') === 'G C D G' && /Capo 2 \(G shapes\)/.test(stage.setup) && stage.img && !/PRIVATE/.test(stage.text), `With no connection, the app reopens and the show plays: G shapes for capo 2, the picture, no private notes (${stage.chords.join(' ')})`);
  await p.click('#stExit');
  await modalPick(p, /Leave the performance/, 'button[data-value="leave"]');
  await p.waitForFunction(() => SCCore.view === 'perform');
  await context.setOffline(false);
  // 6. backup and check
  await tab(p, 'capture');
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#btnBackup')]);
  const backup = path.join(OUT, 'workflow-backup.json');
  await d.saveAs(backup);
  await p.setInputFiles('#fileCheck', backup);
  const checked = await waitNotice(p, /Checked/);
  ok(/1 idea matches exactly/.test(checked) && /1 song matches exactly/.test(checked) && /1 attachment of 1 matches/.test(checked) && /1 setlist of 1 matches exactly/.test(checked), 'Check a saved file: the recording with its correction, the song with its linked material, the attachment and the setlist all match');
  const after = await snapshot(p);
  ok(JSON.stringify(after) === JSON.stringify(original), 'Backing up and checking changed nothing in the library');
  const origErrors = p.errors.slice();
  // 7. restore into a separate, empty library
  const fresh = await openApp(browser);
  const q = fresh.page;
  await q.setInputFiles('#fileRestore', backup);
  await waitNotice(q, /Restore finished/);
  const restored = await snapshot(q);
  ok(JSON.stringify(restored) === JSON.stringify(original), 'In a separate empty library the restore is identical: recording bytes, corrected notes, lyrics, versions, arrangement, attachment bytes, links, setlist and its prepared show');
  await tab(q, 'perform');
  await q.click('#setlistList button[data-set]');
  await q.click('#sStart');
  await q.waitForFunction(() => SCCore.view === 'stage');
  ok(/Lines for the/.test(await q.textContent('#stChart')) && await q.$eval('#stChart img.stage-image', (i) => i.complete && i.naturalWidth === 192), 'The restored show performs there too');
  ok(origErrors.length === 0 && q.errors.length === 0, 'No script errors' + (origErrors.concat(q.errors).length ? ': ' + origErrors.concat(q.errors).join(' | ') : ''));
  await fresh.context.close();
  await context.close();
  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
