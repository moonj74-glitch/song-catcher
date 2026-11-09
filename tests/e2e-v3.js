// Song Catcher 0.3.0 — the three reliability fixes from GPT's second review, tested in Chromium.
const { chromium } = require('./pw.js');
const path = require('path'), fs = require('fs');
const SC = require('../song-catcher/detect.js');
const OUT = process.env.SHOTS || '/tmp/claude-0/sc-v3';
fs.mkdirSync(OUT, { recursive: true });
const URL = 'http://localhost:8765/';
const MARY = path.join(__dirname, 'mary.wav');
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };
const section = (t) => console.log('\n== ' + t);

const INIT = () => {
  window.__fail = {};
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...a) {
    if (window.__fail[this.name]) throw new DOMException('Simulated full storage', 'QuotaExceededError');
    return put.apply(this, a);
  };
};
const noticeText = async (p) => (await p.textContent('#notice')).replace(/OK$/, '').trim();
const ready = (p) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 20000 });
const notes = (p) => p.evaluate(() => SongCatcher.cur.idea.notes.map((n) => [n.start, n.end, n.midi, !!n.edited]));
const badges = (p) => p.$$eval('#ideaList .badge', (b) => b.map((x) => x.textContent));
// raw IndexedDB helpers that run inside the page, bypassing the app
// (Sent as one expression: the app's security rules forbid building code from text inside the page.)
const idb = (p, fn, arg) => p.evaluate(`(async () => {
  const d = await new Promise((r) => { const q = indexedDB.open('song-catcher'); q.onsuccess = () => r(q.result); });
  const out = await (${fn.toString()})(d, ${JSON.stringify(arg === undefined ? null : arg)}); d.close(); return out;
})()`);
const R = (q) => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });

async function newPage(browser) {
  const context = await browser.newContext({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 1200, height: 900 } });
  await context.addInitScript(INIT);
  const page = await context.newPage();
  page.errors = []; page.dialogs = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => { page.dialogs.push(d.type()); d.accept(); });
  await page.goto(URL);
  return { context, page };
}
async function grab(page, click, name) {
  const [d] = await Promise.all([page.waitForEvent('download'), click()]);
  const file = path.join(OUT, name || d.suggestedFilename());
  await d.saveAs(file);
  return file;
}
async function goHome(page) { await page.click('#goHome'); await page.waitForSelector('#home:not([hidden])'); }
async function importMary(page) { await page.setInputFiles('#fileAudio', MARY); await ready(page); }
async function restore(page, file, re) {
  await page.setInputFiles('#fileRestore', file);
  const t = await waitNotice(page, re);
  await page.waitForTimeout(400);
  if (await page.isVisible('#edit')) await goHome(page);
  return t;
}
async function openByTitle(page, pred) {
  await page.evaluate(`(() => { const f = (${pred.toString()}); [...document.querySelectorAll('#ideaList li button')].find((x) => f(x.querySelector('.t').textContent)).click(); })()`);
  await page.waitForSelector('#edit:not([hidden])');
}
async function waitNotice(page, re) { await page.waitForFunction((s) => new RegExp(s).test(document.querySelector('#notice').textContent), re.source, { timeout: 15000 }); return noticeText(page); }

(async () => {
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'],
  });

  /* ------------------------------------------------------------ */
  section('1. Restore inspects the stored recording, not just the idea details');
  let { context, page } = await newPage(browser);
  await importMary(page);
  await page.evaluate(() => { const i = 1; const b = SongCatcher.noteBox(i); return b; });
  let b = await page.evaluate(() => SongCatcher.noteBox(1));
  await page.mouse.click((b.x0 + b.x1) / 2, b.y);
  await page.click('[data-act="up"]');
  await page.waitForTimeout(500);
  const corrected = await notes(page);
  const ideaId = await page.evaluate(() => SongCatcher.cur.idea.id);
  const origAudio = fs.readFileSync(MARY);
  const copy = await grab(page, () => page.click('#xCopy'), 'copy-1.json');
  await page.waitForTimeout(400);
  await goHome(page);

  // GPT's reproduction: idea details present, recording missing
  await idb(page, (d, id) => new Promise((r) => { const t = d.transaction('audio', 'readwrite'); t.objectStore('audio').delete(id); t.oncomplete = r; }), ideaId);
  await page.reload(); await page.waitForSelector('#home:not([hidden])');
  ok((await badges(page)).includes('Recording missing'), 'Home screen shows "Recording missing" for the idea (' + (await badges(page)).join(', ') + ')');
  await page.click('#ideaList li button');
  await page.waitForSelector('#edit:not([hidden])');
  await page.waitForTimeout(300);
  const em = await page.textContent('#analysisMsg');
  ok(/missing from this device/.test(em) && /notes and corrections are still here/.test(em), 'Editor explains the recording is missing and the notes are kept');
  ok(JSON.stringify(await notes(page)) === JSON.stringify(corrected), 'Opening an idea with a missing recording does not touch its corrected notes');
  await goHome(page);
  await page.setInputFiles('#fileCheck', copy);
  let t = await waitNotice(page, /Checked/);
  ok(/recording stored on this device is missing or damaged/.test(t) && !/1 idea matches/.test(t), 'Check a saved file refuses to mark it checked while the stored recording is missing: "' + t.slice(0, 160) + '…"');
  t = await restore(page, copy, /Restore finished|Nothing/);
  ok(/put back from the file and checked after saving/.test(t) && !/already here and identical/.test(t), 'Restore puts the missing recording back instead of reporting "identical": "' + t + '"');
  let au = await idb(page, async (d, id) => { const x = await new Promise((res) => { const q = d.transaction('audio').objectStore('audio').get(id); q.onsuccess = () => res(q.result); }); return x ? Array.from(new Uint8Array(x.buf)) : null; }, ideaId);
  ok(au && Buffer.compare(Buffer.from(au), origAudio) === 0, `Restored recording is byte-for-byte the original (${au ? au.length : 0} bytes)`);
  ok((await badges(page)).includes('Copy checked'), 'Status is "Copy checked" after the repair (' + (await badges(page)).join(', ') + ')');
  await page.click('#ideaList li button');
  await page.waitForSelector('#edit:not([hidden])');
  await page.waitForTimeout(500);
  ok(JSON.stringify(await notes(page)) === JSON.stringify(corrected), 'Notes and corrections are untouched by the repair');
  ok(await page.isHidden('#analysisMsg'), 'Editor no longer reports a missing recording');
  const playable = await page.evaluate(() => new Promise((r) => { const a = SongCatcher.cur.audioEl; if (!a) return r(-1); if (a.readyState >= 1) r(a.duration); else a.onloadedmetadata = () => r(a.duration); setTimeout(() => r(-2), 4000); }));
  ok(playable > 4, `Repaired recording plays (${playable.toFixed(2)} s)`);
  await goHome(page);

  // damaged recording: same length, one byte changed
  await idb(page, (d, id) => new Promise((r) => {
    const s = d.transaction('audio', 'readwrite').objectStore('audio');
    const q = s.get(id); q.onsuccess = () => { const v = q.result; const u = new Uint8Array(v.buf.slice(0)); u[5000] ^= 0xff; v.buf = u.buffer; s.put(v, id); s.transaction.oncomplete = r; };
  }), ideaId);
  t = await restore(page, copy, /Restore finished|Nothing/);
  ok(/put back from the file/.test(t), 'A damaged stored recording (one changed byte) is also put back: "' + t.slice(0, 120) + '…"');
  au = await idb(page, async (d, id) => { const x = await new Promise((res) => { const q = d.transaction('audio').objectStore('audio').get(id); q.onsuccess = () => res(q.result); }); return Array.from(new Uint8Array(x.buf)); }, ideaId);
  ok(Buffer.compare(Buffer.from(au), origAudio) === 0, 'Damaged recording replaced with the exact original');
  // restoring again now really is identical
  t = await restore(page, copy, /Nothing new to restore/);
  ok(/already here and identical, recording included/.test(t), 'Restoring again now correctly reports identical: "' + t + '"');

  // repair fails because the device cannot save: reported only as a failure
  await idb(page, (d, id) => new Promise((r) => { const t2 = d.transaction('audio', 'readwrite'); t2.objectStore('audio').delete(id); t2.oncomplete = r; }), ideaId);
  await page.evaluate(() => (window.__fail.audio = true));
  t = await restore(page, copy, /Nothing was restored/);
  ok(/could not be put back/.test(t) && !/identical|put back from the file and checked/.test(t), 'If the repair cannot be saved, it is reported only as a failure: "' + t + '"');
  await page.evaluate(() => (window.__fail = {}));
  await restore(page, copy, /Restore finished/);

  /* ------------------------------------------------------------ */
  section('1b. Octave setting and protected spans are part of the comparison');
  await page.click('#ideaList li button');
  await page.waitForSelector('#edit:not([hidden])');
  await page.selectOption('#octave', '-1');
  await page.waitForTimeout(500);
  ok(/changed since your last copy/.test(await page.textContent('#exportState')), 'Changing the guitar octave setting counts as a change since the copy');
  await goHome(page);
  await page.setInputFiles('#fileCheck', copy);
  t = await waitNotice(page, /Checked/);
  ok(/is a different version/.test(t), 'Check a saved file: a copy with a different octave setting is a different version');
  t = await restore(page, copy, /Restore finished|Nothing/);
  ok(/restored copy/.test(t) && !/identical/.test(t), 'Restore keeps both versions instead of calling them identical: "' + t + '"');
  // back to the copied version, then change only one note's protected span
  await openByTitle(page, (t) => t === 'mary');
  ok((await page.evaluate(() => SongCatcher.cur.idea.id)) === ideaId, 'Opened the original idea');
  await page.selectOption('#octave', 'auto');
  await page.waitForTimeout(500);
  ok(/read back a saved file/.test(await page.textContent('#exportState')), 'Setting the octave back matches the checked copy again');
  await page.evaluate(() => { const n = SongCatcher.cur.idea.notes[0]; n.span = [n.span[0], n.span[1] + 0.25]; });
  await page.selectOption('#octave', 'auto'); // triggers a save
  await page.evaluate(() => document.querySelector('#octave').dispatchEvent(new Event('change')));
  await page.waitForTimeout(500);
  ok(/changed since your last copy/.test(await page.textContent('#exportState')), 'A different protected span counts as a different version');
  await context.close();

  /* ------------------------------------------------------------ */
  section('2. Notes saved by version 0.1.0 keep their trimming corrections');
  ({ context, page } = await newPage(browser));
  await importMary(page); // gives real detected notes to build the old-version data from
  const det = await page.evaluate(() => SongCatcher.cur.idea.notes.map((n) => ({ start: n.start, end: n.end, midi: n.midi })));
  console.log('      detected: ' + det.map((n) => `${SC.midiName(n.midi)} ${n.start}-${n.end}`).join(', '));
  await goHome(page);
  // Build a version 0.1.0 idea: no spans, no check value, no fingerprint version, old export record.
  // Note 4 was already trimmed in version 0.1.0 (its last half removed) and marked checked.
  const trimmed = det[4];
  const legacyNotes = det.map((n, i) => ({ id: 'old' + i, start: n.start, end: i === 4 ? +((n.start + n.end) / 2).toFixed(3) : n.end, midi: n.midi, cents: 0, conf: 0.9, edited: i === 4 }));
  const mary = Array.from(origAudio);
  await idb(page, (d, a) => new Promise((r) => {
    const t2 = d.transaction(['ideas', 'audio'], 'readwrite');
    t2.objectStore('ideas').clear(); t2.objectStore('audio').clear();
    const now = Date.now();
    t2.objectStore('ideas').put({ id: 'idea_legacy', title: 'Old idea', createdAt: now - 1e6, updatedAt: now - 5e5, lastOpenedAt: now, source: 'import',
      audioName: 'mary.wav', audioMime: 'audio/wav', audioSize: a.mary.length, duration: 4.29, notes: a.notes, line: null, tuningCents: -18,
      sensitivity: 0.5, analyzedAt: now - 9e5, analysisError: '', octaveMode: 'auto', spacing: 'even', view: { zoom: 140, scroll: 0, cursor: 0 },
      lastExportedAt: now - 5e5, exportedVersion: now - 5e5 });
    t2.objectStore('audio').put({ buf: new Uint8Array(a.mary).buffer, mime: 'audio/wav', name: 'mary.wav' }, 'idea_legacy');
    t2.oncomplete = r;
  }), { notes: legacyNotes, mary });
  await page.reload(); await page.waitForSelector('#home:not([hidden])');
  const mig = await idb(page, async (d) => await new Promise((res) => { const q = d.transaction('ideas').objectStore('ideas').get('idea_legacy'); q.onsuccess = () => res(q.result); }));
  ok(mig.notes.every((n) => SC.validSpan(n.span)), 'Migration gives every old note a protected span before any editing');
  ok(mig.audioCrc != null && mig.keySchema === 4 && /^[0-9a-f]{64}$/.test(mig.audioSha256 || '') && !('lastExportedAt' in mig), 'Migration adds the check value and the SHA-256 fingerprint (key schema 4, since the security review), and converts the old export record');
  ok((await badges(page)).includes('Download requested'), 'Old export record shows as "Download requested", not checked (' + (await badges(page)).join(', ') + ')');
  await page.click('#ideaList li button');
  await page.waitForSelector('#edit:not([hidden])');
  // GPT's case: shorten an unchecked old note (note 0) by dragging its end left, after upgrading
  b = await page.evaluate(() => SongCatcher.noteBox(0));
  await page.mouse.click((b.x0 + b.x1) / 2, b.y);
  await page.mouse.move(b.x1 - 2, b.y); await page.mouse.down();
  await page.mouse.move(b.x1 - 15, b.y, { steps: 4 }); await page.mouse.move(b.x1 - 25, b.y, { steps: 4 }); await page.mouse.up();
  await page.waitForTimeout(300);
  const before = await notes(page);
  const n0 = before[0], orig0 = det[0];
  console.log(`      note 0 trimmed after upgrade: ${orig0.start}-${orig0.end} -> ${n0[0]}-${n0[1]}; note 4 trimmed in 0.1.0: ${trimmed.start}-${trimmed.end} -> ${before[4][0]}-${before[4][1]}`);
  ok(n0[3] && n0[1] < orig0.end - 0.1, 'Old note shortened by dragging in the editor');
  for (const sens of [0.5, 1]) {
    await page.evaluate((v) => { document.querySelector('#sens').value = v; document.querySelector('#sens').dispatchEvent(new Event('change')); }, sens);
    await page.click('#btnReanalyze');
    await page.waitForFunction(() => document.querySelector('#progress').hidden);
    const after = await notes(page);
    const refill0 = after.some((n) => !n[3] && Math.min(n[1], orig0.end) - Math.max(n[0], n0[1]) > 1e-6);
    const refill4 = after.some((n) => !n[3] && Math.min(n[1], trimmed.end) - Math.max(n[0], before[4][1]) > 1e-6);
    const kept = before.filter((n) => n[3]).every((e) => after.some((x) => JSON.stringify(x) === JSON.stringify(e)));
    ok(!refill0 && !refill4 && kept, `Detect again (sensitivity ${sens}): neither trimmed part is refilled, corrections intact (${after.map((n) => SC.midiName(n[2]) + (n[3] ? '*' : '') + ' ' + n[0] + '-' + n[1]).join(', ')})`);
  }
  // a copy made by version 0.1.0 (notes without spans) restored into an empty library
  await goHome(page);
  const oldCopy = { format: 'song-catcher', kind: 'idea', version: 1, app: '0.1.0', exportedAt: Date.now(),
    items: [{ idea: Object.assign({}, mig, { id: 'idea_oldfile', notes: legacyNotes.map((n) => Object.assign({}, n)), keySchema: undefined, audioCrc: undefined }), audio: { name: 'mary.wav', mime: 'audio/wav', data: origAudio.toString('base64') } }] };
  delete oldCopy.items[0].idea.keySchema; delete oldCopy.items[0].idea.audioCrc; delete oldCopy.items[0].idea.verifiedKey;
  fs.writeFileSync(path.join(OUT, 'old-copy.json'), JSON.stringify(oldCopy));
  await context.close();
  ({ context, page } = await newPage(browser));
  await page.setInputFiles('#fileRestore', path.join(OUT, 'old-copy.json'));
  t = await waitNotice(page, /Restore finished|Nothing/);
  ok(/1 idea restored/.test(t), 'A copy made by version 0.1.0 restores into an empty library: "' + t + '"');
  await page.waitForSelector('#edit:not([hidden])');
  ok(await page.evaluate(() => SongCatcher.cur.idea.notes.every((n) => SC.validSpan(n.span))), 'Its notes get protected spans on the way in');
  const rb4 = await notes(page);
  await page.click('#btnReanalyze');
  await page.waitForFunction(() => document.querySelector('#progress').hidden);
  const ra = await notes(page);
  ok(!ra.some((n) => !n[3] && Math.min(n[1], trimmed.end) - Math.max(n[0], rb4[4][1]) > 1e-6), 'Detect again does not refill the part trimmed in 0.1.0 after restoring the old copy');
  ok(/read back a saved file/.test(await page.textContent('#exportState')), 'The restored old copy matches the file it came from');
  // a version 0.2.0 checked mark (a weak CRC fingerprint) is not carried over since the security review: the copy must be checked again
  await goHome(page);
  await idb(page, (d) => new Promise((r) => {
    const s = d.transaction('ideas', 'readwrite').objectStore('ideas');
    const q = s.getAll(); q.onsuccess = () => {
      const i = q.result[0];
      const body = JSON.stringify([i.title, i.notes.map((n) => [n.start, n.end, n.midi, !!n.edited]), i.cleared || []]);
      i.verifiedKey = ((i.audioCrc >>> 0) || 0).toString(16) + '-' + SC.crc32(new TextEncoder().encode(body)).toString(16);
      i.verifiedAt = Date.now(); delete i.keySchema; s.put(i); s.transaction.oncomplete = r;
    };
  }));
  await page.reload(); await page.waitForSelector('#home:not([hidden])');
  ok(!(await badges(page)).includes('Copy checked') && (await badges(page)).includes('Check your copy again'), 'A "Copy checked" mark made by version 0.2.0 is cleared after upgrading and the idea says "Check your copy again", not that it changed (' + (await badges(page)).join(', ') + ')');
  ok(page.errors.length === 0, 'No script errors' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  await context.close();

  /* ------------------------------------------------------------ */
  section('3. A rescued recording stays available until downloaded or discarded');
  ({ context, page } = await newPage(browser));
  await page.selectOption('#recBeat', '100'); // (v0.9.2) recorded to a beat: a rescued recording keeps it too
  await page.click('#btnRecord');
  await page.waitForTimeout(1700);
  await page.evaluate(() => { window.__fail.chunks = true; window.__fail.audio = true; window.__fail.ideas = true; });
  await page.waitForSelector('#rescue:not([hidden])', { timeout: 10000 });
  ok(/Rescued recording/.test(await page.textContent('#rescue')) && /NOT been saved/.test(await page.textContent('#rescue')), 'Storage failure: a rescue panel appears, saying it is not saved');
  await page.screenshot({ path: OUT + '/rescue-panel.png' });
  // other notices replace the old message: the panel and its button must remain
  await page.click('#notice button:last-child');
  const rbFile = await grab(page, () => page.click('#btnBackup'), 'rescue-backup.json');
  const rbItem = JSON.parse(fs.readFileSync(rbFile, 'utf8')).items.find((x) => x.rescued);
  ok(rbItem && JSON.stringify(rbItem.idea.beat) === '{"bpm":100,"beats":4}', '(v0.9.5) A rescued recording in a backup keeps the beat it was recorded to');
  await waitNotice(page, /Backup download requested/);
  await page.setInputFiles('#fileRestore', MARY); // not a Song Catcher file: shows an error notice
  await waitNotice(page, /not a Song Catcher|could not be read/);
  ok(await page.isVisible('#rescue [data-act="download"]'), 'After other messages replace the notice, the download button is still there');
  await page.evaluate(() => (window.__fail = {}));
  await importMary(page); // move to the editor and back
  await goHome(page);
  ok(await page.isVisible('#rescue [data-act="download"]'), 'After moving between screens, the rescue panel is still there');
  await page.evaluate(() => (window.__fail = { chunks: true, audio: true, ideas: true }));
  const rescued = await grab(page, () => page.click('#rescue [data-act="download"]'), 'rescued.wav');
  const rbuf = fs.readFileSync(rescued);
  const rsr = rbuf.readUInt32LE(24), rsecs = (rbuf.length - 44) / 2 / rsr;
  ok(rbuf.slice(0, 4).toString() === 'RIFF' && rsecs > 1.5, `Download works (${rsecs.toFixed(2)} s WAV at ${rsr} Hz)`);
  ok(/Download requested/.test(await page.textContent('#rescue')) && await page.isVisible('#rescue'), 'After downloading, the panel stays and says "Download requested", not saved');
  await page.setInputFiles('#rescue [data-act="check"] input', MARY);
  t = await waitNotice(page, /is not the same/);
  ok(!/Confirmed/.test(await page.textContent('#rescue')), 'Checking the wrong file does not confirm it');
  await page.setInputFiles('#rescue [data-act="check"] input', rescued);
  await waitNotice(page, /Confirmed/);
  ok(/Confirmed: the file you chose holds this exact recording/.test(await page.textContent('#rescue')), 'Checking the downloaded file confirms it byte for byte');
  // leaving the page while a rescue is held asks first
  page.dialogs = [];
  const p2 = await context.newPage();
  await p2.close();
  // saving into Song Catcher while storage still fails keeps the rescue
  await page.click('#rescue [data-act="save"]');
  t = await waitNotice(page, /still cannot save/);
  ok(await page.isVisible('#rescue [data-act="download"]'), 'If saving into Song Catcher still fails, the rescue stays: "' + t.slice(0, 90) + '…"');
  ok((await idb(page, async (d) => await new Promise((r) => { const q = d.transaction('ideas').objectStore('ideas').count(); q.onsuccess = () => r(q.result); }))) === 1, 'Nothing half-saved is left behind');
  // storage works again: save it in, partial copy cleaned up
  await page.evaluate(() => (window.__fail = {}));
  await page.click('#rescue [data-act="save"]');
  await ready(page);
  ok(await page.isHidden('#rescue'), 'Saved into Song Catcher: the rescue panel is gone');
  const sd = await page.evaluate(() => SongCatcher.cur.idea.duration);
  ok(Math.abs(sd - rsecs) < 0.02, `The saved idea is the full rescued recording (${sd.toFixed(2)} s of ${rsecs.toFixed(2)} s)`);
  ok(await page.evaluate(() => JSON.stringify(SongCatcher.cur.idea.beat)) === '{"bpm":100,"beats":4}', 'It keeps the beat it was recorded to (100 BPM, 4 a bar), as a recording saved normally does');
  await goHome(page);
  await page.selectOption('#recBeat', '0');
  ok(await page.isHidden('#recovery'), 'The partial copy of the same recording is no longer offered for recovery');
  // a second rescue, deliberately discarded
  await page.click('#btnRecord');
  await page.waitForTimeout(1200);
  await page.evaluate(() => { window.__fail.chunks = true; window.__fail.audio = true; window.__fail.ideas = true; window.__fail.sessions = true; });
  await page.waitForSelector('#rescue:not([hidden])', { timeout: 10000 });
  page.dialogs = [];
  const bu = await page.evaluate(() => new Promise((r) => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); r(e.defaultPrevented); }));
  ok(bu, 'Closing or reloading the page while a rescue is held triggers the browser’s "leave page?" warning');
  await page.click('#rescue [data-act="discard"]');
  ok(page.dialogs.includes('confirm') && await page.isHidden('#rescue'), 'Discard asks for confirmation, then removes it');
  const bu2 = await page.evaluate(() => new Promise((r) => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); r(e.defaultPrevented); }));
  ok(!bu2, 'With nothing held, leaving the page no longer warns');
  ok(page.errors.length === 0, 'No script errors' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  await context.close();

  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
