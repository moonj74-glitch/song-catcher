// Song Catcher v0.8.2–v0.9.1: joining two captured ideas into a new one (a verse hum and a chorus hum):
// both recordings one after the other, all notes with their corrections and deletions moved along,
// and both originals untouched; keeping part of an idea; then a beat to sing to while recording. Phone-sized screen. Runs its own server on port 8782. (Chromium with
// a fake microphone, not Safari.)
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8782, URL = `http://localhost:${PORT}/`;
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
const ready = (p) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 20000 });
const savedNow = (p) => p.waitForFunction(() => /Saved on this device/.test(document.querySelector('#saveState').textContent), null, { timeout: 5000 });
const snap = (p, id) => p.evaluate(async (id) => { const i = await SCCore.store.get('ideas', id), a = await SCCore.store.get('audio', id); return { title: i.title, notes: JSON.stringify(i.notes), cleared: JSON.stringify(i.cleared || []), crc: SC.crc32(new Uint8Array(a.buf)), dur: i.duration }; }, id);

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 390, height: 844 } });
  const p = await context.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(URL);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  // two ideas: the first named "Verse" with one note corrected and one deleted, the second "Chorus"
  const record = async (title) => {
    await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
    await p.click('#btnRecord'); await p.waitForTimeout(2600); await p.click('#btnStop'); await ready(p);
    await p.fill('#title', title); await p.press('#title', 'Tab');
    return p.evaluate(() => SongCatcher.cur.idea.id);
  };
  const verse = await record('Verse (test)');
  await p.click('#tab rect[data-i="0"]'); await p.click('[data-act="up"]');
  await p.click('#tab rect[data-i="2"]'); await p.click('[data-act="delete"]');
  await savedNow(p);
  const chorus = await record('Chorus (test)');
  await savedNow(p);
  const v0 = await snap(p, verse), c0 = await snap(p, chorus);
  const vNotes = JSON.parse(v0.notes), cNotes = JSON.parse(c0.notes);
  // join from the verse: the chorus goes after it
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
  await p.click(`#ideaList li button:has-text("Verse (test)")`); await p.waitForSelector('#edit:not([hidden])');
  await p.click('#btnJoin');
  await p.waitForFunction(() => document.querySelector('#modal').open);
  ok(await p.$$eval('#mdBody .pick-item', (a) => a.map((b) => b.textContent).join('|')).then((t) => /Chorus \(test\)/.test(t) && !/Verse \(test\)/.test(t)), 'Join offers the other ideas (not this one)');
  await p.click(`#mdBody .pick-item[data-idea="${chorus}"]`);
  await p.waitForFunction((v) => SongCatcher.cur && SongCatcher.cur.idea.id !== v && SongCatcher.cur.idea.source === 'join', verse, { timeout: 15000 });
  const j = await p.evaluate(async () => { const i = SongCatcher.cur.idea, a = await SCCore.store.get('audio', i.id); return { id: i.id, title: i.title, notes: i.notes, cleared: i.cleared, dur: i.duration, from: i.joinedFrom, bytes: a.buf.byteLength, crcOk: SC.crc32(new Uint8Array(a.buf)) === i.audioCrc }; });
  const offset = v0.dur + 0.5;
  ok(j.title === 'Verse (test) + Chorus (test)' && JSON.stringify(j.from) === JSON.stringify([verse, chorus]) && j.crcOk && Math.abs(j.dur - (v0.dur + 0.5 + c0.dur)) < 0.15,
    `A new idea "${j.title}": both recordings one after the other with half a second between (${j.dur.toFixed(1)} s = ${v0.dur.toFixed(1)} + 0.5 + ${c0.dur.toFixed(1)}), saved and checked`);
  const firstPart = j.notes.slice(0, vNotes.length), secondPart = j.notes.slice(vNotes.length);
  ok(j.notes.length === vNotes.length + cNotes.length && firstPart.every((n, k) => n.midi === vNotes[k].midi && n.start === vNotes[k].start && n.edited === vNotes[k].edited) &&
    secondPart.every((n, k) => n.midi === cNotes[k].midi && Math.abs(n.start - (cNotes[k].start + offset)) < 0.002) && firstPart[0].edited,
    `All ${j.notes.length} notes are there: the verse's as they were (its correction still marked), the chorus's moved along by ${offset.toFixed(1)} s`);
  ok(JSON.parse(v0.cleared).length === 1 && j.cleared.length === 1 + JSON.parse(c0.cleared).length, 'The note deleted from the verse stays deleted in the joined idea (Detect again will not bring it back)');
  ok(await p.textContent('#notice').then((t) => /Both originals are unchanged/.test(t)), 'The message says both originals are unchanged');
  const v1 = await snap(p, verse), c1 = await snap(p, chorus);
  ok(JSON.stringify(v1) === JSON.stringify(v0) && JSON.stringify(c1) === JSON.stringify(c0), 'And they are: the verse and the chorus are exactly as before, recordings byte for byte');
  await p.click('#pBoth');
  await p.waitForTimeout(900);
  const playing = await p.evaluate(() => SongCatcher.cur.audioEl && !SongCatcher.cur.audioEl.paused && SongCatcher.cur.audioEl.currentTime > 0);
  await p.click('#pStop');
  ok(playing, 'The joined recording plays');
  ok(await p.evaluate(async () => (await SCCore.store.all('ideas')).length) === 3, 'Three ideas now: the two originals and the joined one');
  // keep part of an idea (v0.9.1): the verse's first three notes (the corrected one, and the deleted note's place) as a new idea
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
  await p.locator('#ideaList li button', { has: p.locator('span.t', { hasText: /^Verse \(test\)$/ }) }).click(); await p.waitForSelector('#edit:not([hidden])');
  await p.waitForFunction((v) => SongCatcher.cur && SongCatcher.cur.idea.id === v, verse);
  const A = vNotes[0].start, B = vNotes[2].end;
  await p.evaluate(([a, b]) => { SongCatcher.cur.region = { a, b }; }, [A, B]);
  await p.click('#btnPart'); await p.waitForFunction(() => document.querySelector('#modal').open);
  const shown = [await p.$eval('#kpFrom', (x) => x.value), await p.$eval('#kpTo', (x) => x.value)];
  ok(shown[0] === '0:' + A.toFixed(1).padStart(4, '0') && shown[1] === '0:' + B.toFixed(1).padStart(4, '0'), `Keep part starts from the part chosen on the time strip (${shown.join(' to ')})`);
  await p.click('#mdButtons button.primary');
  await p.waitForFunction((v) => SongCatcher.cur && SongCatcher.cur.idea.id !== v && SongCatcher.cur.idea.source === 'part', verse, { timeout: 15000 });
  const part = await p.evaluate(async () => { const i = SongCatcher.cur.idea, a = await SCCore.store.get('audio', i.id); const ab = await new AudioContext().decodeAudioData(a.buf.slice(0)); return { title: i.title, notes: i.notes, cleared: i.cleared, dur: i.duration, of: i.partOf, decoded: ab.duration, crcOk: SC.crc32(new Uint8Array(a.buf)) === i.audioCrc }; });
  ok(part.crcOk && Math.abs(part.dur - (B - A)) < 0.01 && Math.abs(part.decoded - (B - A)) < 0.02 && part.of.id === verse && /^Verse \(test\) \(0:/.test(part.title),
    `A new idea "${part.title}": just that ${part.dur.toFixed(2)} s of the recording, saved and checked`);
  ok(part.notes.length === 3 && part.notes.every((n, k) => n.midi === vNotes[k].midi && Math.abs(n.start - (vNotes[k].start - A)) < 0.002 && Math.abs(n.end - (vNotes[k].end - A)) < 0.002) && part.notes[0].edited && part.notes[0].start === 0,
    'Its three notes are the verse\'s, moved to the start, the correction still marked');
  ok(part.cleared.length === 1 && part.cleared[0][0] >= 0 && part.cleared[0][1] <= part.dur, 'The note deleted from the verse stays deleted in the part');
  ok(/Kept .* of “Verse \(test\)” as a new idea .*3 notes.*The original is unchanged/.test(await p.textContent('#notice')), 'The message says what was kept and that the original is unchanged');
  ok(JSON.stringify(await snap(p, verse)) === JSON.stringify(v0), 'And it is: the verse is exactly as before, recording byte for byte');
  await p.click('#btnPart'); await p.waitForFunction(() => document.querySelector('#modal').open);
  await p.fill('#kpFrom', '0:00.5'); await p.fill('#kpTo', '0.6'); await p.click('#mdButtons button.primary');
  await p.waitForFunction(() => /at least a third of a second/.test(document.querySelector('#notice').textContent));
  await p.click('#btnPart'); await p.waitForFunction(() => document.querySelector('#modal').open);
  await p.fill('#kpFrom', 'soon'); await p.press('#kpTo', 'Enter');
  await p.waitForFunction(() => /could not be read/.test(document.querySelector('#notice').textContent));
  ok(await p.evaluate(async () => (await SCCore.store.all('ideas')).length) === 4, 'A part too short to keep, or a time that cannot be read, is refused, and nothing is made');
  // (v0.9.2, from the review) Return on a checkbox in a dialog does not save it; Return in a text box does
  await p.evaluate(() => { const b = document.createElement('div'); b.innerHTML = '<input id="tA"> <input id="tB"> <label><input type="checkbox" id="tC"> ok</label>'; window.__md = SCCore.lib.modal('Test', b, [{ label: 'Cancel', value: false }, { label: 'Save', value: 'saved', primary: true }]); });
  await p.focus('#tC'); await p.keyboard.press('Enter'); await p.waitForTimeout(150);
  const stillOpen = await p.evaluate(() => document.querySelector('#modal').open);
  await p.focus('#tB'); await p.keyboard.press('Enter');
  ok(stillOpen && await p.evaluate(() => window.__md) === 'saved', 'In a dialog with two boxes and a checkbox, Return on the checkbox leaves it open; Return in a box saves it');
  // a corrected note trimmed short and left out of a part: the time it protected inside the part stays protected
  const pp = await p.evaluate(() => { const i = SongCatcher.cur.idea, n = i.notes[0], full = n.end; n.span = [n.start, full]; n.end = +(n.start + 0.12).toFixed(3); n.edited = true; i.fingering = 'closed'; return { start: n.start, full, dur: i.duration }; });
  const A2 = +(pp.start + 0.2).toFixed(3);
  await p.evaluate(([a, b]) => { SongCatcher.cur.region = { a, b }; }, [A2, pp.dur]);
  const partId = await p.evaluate(() => SongCatcher.cur.idea.id);
  await p.click('#btnPart'); await p.waitForFunction(() => document.querySelector('#modal').open); await p.click('#mdButtons button.primary');
  await p.waitForFunction((v) => SongCatcher.cur && SongCatcher.cur.idea.id !== v && SongCatcher.cur.idea.source === 'part', partId, { timeout: 15000 });
  const p2 = await p.evaluate(() => ({ cleared: SongCatcher.cur.idea.cleared, fingering: SongCatcher.cur.idea.fingering, gf: document.querySelector('#gFinger').value }));
  const prot = p2.cleared.find((c) => c[0] === 0);
  ok(prot && Math.abs(prot[1] - (pp.full - A2)) < 0.01 && p2.fingering === 'closed' && p2.gf === 'closed',
    `The part keeps the corrected note's protected time (0–${prot ? prot[1].toFixed(2) : '?'} s), so Detect again will not refill it; it keeps the fingering choice too`);
  await p.click('#btnReanalyze'); await ready(p);
  ok(await p.evaluate((c) => SongCatcher.cur.idea.notes.every((n) => n.end <= c[1] + 0.01 || n.start >= c[1] - 0.01 || n.end <= c[0]), prot || [0, 0]), 'And Detect again on the part puts no note in that protected time');
  // a part asked to end past the sound this device decodes ends where the sound ends, with no empty notes
  const real = await p.evaluate(async () => { const a = await SCCore.store.get('audio', SongCatcher.cur.idea.id); return (await new AudioContext().decodeAudioData(a.buf.slice(0))).duration; });
  await p.evaluate(([a, b, r]) => { const i = SongCatcher.cur.idea; i.duration = b; i.notes.push({ id: 'n_tail', midi: 60, start: +(r + 0.2).toFixed(3), end: +(r + 0.5).toFixed(3) }); SongCatcher.cur.region = { a, b }; }, [Math.max(0, real - 0.6), real + 1, real]);
  const p3from = await p.evaluate(() => SongCatcher.cur.idea.id);
  await p.click('#btnPart'); await p.waitForFunction(() => document.querySelector('#modal').open); await p.click('#mdButtons button.primary');
  await p.waitForFunction((v) => SongCatcher.cur && SongCatcher.cur.idea.id !== v, p3from, { timeout: 15000 });
  const p3 = await p.evaluate(() => ({ dur: SongCatcher.cur.idea.duration, okNotes: SongCatcher.cur.idea.notes.every((n) => n.end > n.start && n.end <= SongCatcher.cur.idea.duration + 0.001) }));
  ok(Math.abs(p3.dur - Math.min(0.6, real)) < 0.03 && p3.okNotes, `A part asked to run 1 s past the end stops where the sound ends (${p3.dur.toFixed(2)} s), every note with a length`);
  // (v0.9.5) a good copy of the chorus first, to restore it once it is damaged below
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
  await p.locator('#ideaList li button', { has: p.locator('span.t', { hasText: /^Chorus \(test\)$/ }) }).click(); await p.waitForSelector('#edit:not([hidden])');
  const chorusCopy = path.join(os.tmpdir(), 'sc-join-chorus-copy-' + process.pid + '.json');
  const [cdl] = await Promise.all([p.waitForEvent('download'), p.click('#xCopy')]); await cdl.saveAs(chorusCopy);
  // a recording damaged on this device is never cut or joined into a new, "checked" one
  await p.evaluate(async (id) => { const a = await SCCore.store.get('audio', id), b = a.buf.slice(0); new Uint8Array(b)[200] ^= 0xff; await SCCore.store.put('audio', Object.assign({}, a, { buf: b }), id); }, chorus);
  const before = await p.evaluate(async () => (await SCCore.store.all('ideas')).length);
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
  await p.locator('#ideaList li button', { has: p.locator('span.t', { hasText: /^Chorus \(test\)$/ }) }).click(); await p.waitForSelector('#edit:not([hidden])');
  await p.evaluate(() => { document.querySelector('#notice').textContent = ''; });
  await p.click('#btnPart'); await p.waitForFunction(() => document.querySelector('#modal').open); await p.click('#mdButtons button.primary');
  await p.waitForFunction(() => /no longer matches the check value/.test(document.querySelector('#notice').textContent), null, { timeout: 8000 }).catch(() => {});
  const refusedPart = /no longer matches the check value it was saved with.*no part was made/.test(await p.textContent('#notice'));
  await p.evaluate(() => { document.querySelector('#notice').textContent = ''; });
  await p.click('#btnJoin'); await p.waitForFunction(() => document.querySelector('#modal').open);
  await p.click(`#mdBody .pick-item[data-idea="${verse}"]`);
  await p.waitForFunction(() => /no longer matches the check value/.test(document.querySelector('#notice').textContent), null, { timeout: 8000 }).catch(() => {});
  const refusedJoin = /no longer matches the check value it was saved with.*they could not be joined/.test(await p.textContent('#notice'));
  ok(refusedPart && refusedJoin && await p.evaluate(async () => (await SCCore.store.all('ideas')).length) === before, 'A recording damaged on this device is not cut into a part or joined: it says so, and nothing new is made');
  // (v0.9.5, from the review) an idea from before the SHA-256 fingerprint whose recording is damaged here is repaired from a good copy, not added again
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home'); // (closes the chorus, so the editor cannot save its copy back)
  await p.evaluate(async (id) => { const i = await SCCore.store.get('ideas', id); delete i.audioSha256; await SCCore.store.put('ideas', i); }, chorus);
  await p.evaluate(() => { document.querySelector('#notice').textContent = ''; });
  await p.setInputFiles('#fileRestore', chorusCopy);
  await p.waitForFunction(() => /put back from the file|restored copy|Not restored|Restore finished/.test(document.querySelector('#notice').textContent), null, { timeout: 15000 }).catch(() => {});
  const rmsg = await p.textContent('#notice'), rep = await snap(p, chorus);
  ok(/put back from the file/.test(rmsg) && !/restored copy/.test(rmsg) && rep.crc === c0.crc && await p.evaluate(async () => (await SCCore.store.all('ideas')).length) === before,
    'A recording damaged before the upgrade (no SHA-256 yet) is repaired from a good copy, byte for byte, not added again as a copy');
  // (v0.9.5, from the review) a 23-minute WAV from before the 128 MB limit, imported and never analysed
  const BIG = 'idea_bigwav_test';
  // Chrome 159 refuses one IndexedDB value above 133,169,152 bytes, slightly below Song Catcher's
  // 128 MiB safety limit. Store this legacy fixture in small test-only chunks and reassemble it inside
  // the browser for this one idea, so the real over-limit cut path is still exercised. No production
  // code or size constant is changed, and no large value crosses the Playwright protocol.
  // Harness stabilization: Vibe Computer Code, 2026-12-18.
  const bigSetup = await p.evaluate(async ([src, id]) => {
    try {
      const n = 68000000, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf), put = (o, t) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, t.charCodeAt(i)); };
      put(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); put(8, 'WAVE'); put(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, 48000, true); v.setUint32(28, 96000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, n * 2, true);
      const i = Object.assign({}, await SCCore.store.get('ideas', src), { id, title: 'Long memo (test)', source: 'import', notes: [], cleared: [], line: null, duration: 0, analyzedAt: 0,
        audioSize: buf.byteLength, audioCrc: SC.crc32(new Uint8Array(buf)), audioName: 'long.wav', audioMime: 'audio/wav', verifiedKey: '', exportRequestedKey: '', verifiedAt: 0, exportRequestedAt: 0 });
      for (const k of ['audioSha256', 'beat', 'partOf', 'joinedFrom', 'marksResetAt']) delete i[k];
      const chunkBytes = 32 * 1024 * 1024, chunks = Math.ceil(buf.byteLength / chunkBytes);
      for (let at = 0, index = 0; at < buf.byteLength; at += chunkBytes, index++) {
        const part = buf.slice(at, Math.min(buf.byteLength, at + chunkBytes));
        await SCCore.store.put('audio', { buf: part, mime: 'audio/wav', name: 'long.wav chunk ' + index }, id + ':chunk:' + index);
      }
      await SCCore.store.put('ideas', i);
      return { ok: true, total: buf.byteLength, chunks };
    } catch (e) { return { ok: false, name: e.name, message: e.message, stack: e.stack }; }
  }, [verse, BIG]);
  if (!bigSetup || !bigSetup.ok) throw new Error('Large-WAV setup failed: ' + JSON.stringify(bigSetup));
  await p.evaluate(({ id, total, chunks }) => {
    const originalGet = SCCore.store.get;
    SCCore.store.get = async (store, key) => {
      if (store !== 'audio' || key !== id) return originalGet(store, key);
      const joined = new Uint8Array(total); let at = 0;
      for (let index = 0; index < chunks; index++) {
        const part = await originalGet(store, id + ':chunk:' + index);
        if (!part) throw new Error('Missing large-WAV test chunk ' + index);
        joined.set(new Uint8Array(part.buf), at); at += part.buf.byteLength;
      }
      if (at !== total) throw new Error('Large-WAV test chunks do not match the expected length');
      return { buf: joined.buffer, mime: 'audio/wav', name: 'long.wav' };
    };
    return null;
  }, { id: BIG, total: bigSetup.total, chunks: bigSetup.chunks });
  const openBig = async () => {
    await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
    await p.locator('#ideaList li button', { has: p.locator('span.t', { hasText: /^Long memo \(test\)$/ }) }).click(); await p.waitForSelector('#edit:not([hidden])');
    await p.waitForFunction(() => document.querySelector('#progress').hidden && /too long for note analysis/.test(document.querySelector('#notice').textContent), null, { timeout: 60000 }).catch(() => {});
  };
  await openBig();
  ok(/too long for note analysis on this device/.test(await p.textContent('#notice')), 'A 23-minute recording says it is too long to analyse and points to Keep part');
  await p.click('#btnPart'); await p.waitForFunction(() => document.querySelector('#modal').open);
  const bigTo = await p.$eval('#kpTo', (x) => x.value);
  await p.fill('#kpFrom', '0'); await p.fill('#kpTo', '60'); await p.click('#mdButtons button.primary');
  await p.waitForFunction((b) => SongCatcher.cur && SongCatcher.cur.idea.id !== b && SongCatcher.cur.idea.source === 'part', BIG, { timeout: 60000 });
  await p.waitForFunction(() => SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 30000 }).catch(() => {});
  const small = await p.evaluate(() => ({ dur: SongCatcher.cur.idea.duration, size: SongCatcher.cur.idea.audioSize, analysed: SongCatcher.cur.idea.analyzedAt > 0 }));
  ok(bigTo === '23:37' && Math.abs(small.dur - 60) < 0.01 && small.size === 44 + 60 * 48000 * 2 && small.analysed,
    `Keep part knows the unanalysed recording's length (to ${bigTo}), cuts 60 s from it exactly, and the part is analysed when it opens`);
  await openBig();
  await p.evaluate(() => { document.querySelector('#notice').textContent = ''; });
  const nIdeas = await p.evaluate(async () => (await SCCore.store.all('ideas')).length);
  await p.click('#btnPart'); await p.waitForFunction(() => document.querySelector('#modal').open);
  await p.fill('#kpFrom', '0'); await p.fill('#kpTo', '1410'); await p.click('#mdButtons button.primary');
  await p.waitForFunction(() => /over the 128 MB limit/.test(document.querySelector('#notice').textContent), null, { timeout: 60000 }).catch(() => {});
  ok(/over the 128 MB limit a backup can hold, so it was not made/.test(await p.textContent('#notice')) && await p.evaluate(async () => (await SCCore.store.all('ideas')).length) === nIdeas,
    'A part bigger than a backup can hold is refused, and nothing is made');
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
  await p.evaluate(() => { document.querySelector('#notice').textContent = ''; });
  const [bdl] = await Promise.all([p.waitForEvent('download', { timeout: 120000 }), p.click('#btnBackup')]);
  const bfile = path.join(os.tmpdir(), 'sc-join-backup-' + process.pid + '.json'); await bdl.saveAs(bfile);
  await p.waitForFunction(() => /over the 128 MB a backup can hold/.test(document.querySelector('#notice').textContent), null, { timeout: 10000 }).catch(() => {});
  const bnote = await p.textContent('#notice'), bjson = JSON.parse(fs.readFileSync(bfile, 'utf8'));
  ok(/Left out because their recordings are over the 128 MB a backup can hold: “Long memo \(test\)”/.test(bnote) && bjson.items.length === nIdeas - 1 && !bjson.items.some((x) => x.idea.id === BIG),
    `One recording too big for a backup no longer stops the backup: the other ${bjson.items.length} are in it, and the big one is named`);
  await p.evaluate(async (id) => { await SCCore.store.del('ideas', id); await SCCore.store.del('audio', id); }, BIG);
  for (const f of [chorusCopy, bfile]) { try { fs.unlinkSync(f); } catch (e) {} }
  // a beat to sing to (v0.9.0): lights while recording, never a sound; kept with the recording and used for the bars
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
  await p.selectOption('#recBeat', '100');
  ok(!(await p.$eval('#recBeatsWrap', (x) => x.hidden)), 'Choosing a beat offers the number of beats in a bar');
  await p.selectOption('#recBeats', '3');
  await p.click('#btnRecord');
  const lit = new Set();
  for (let i = 0; i < 16; i++) { await p.waitForTimeout(150); lit.add(await p.evaluate(() => [...document.querySelectorAll('#recBeatLights .met-light')].findIndex((x) => x.classList.contains('lit')))); }
  const beatInfo = await p.evaluate(() => ({ shown: !document.querySelector('#recBeatBox').hidden, n: document.querySelectorAll('#recBeatLights .met-light').length, text: document.querySelector('#recBeatInfo').textContent }));
  await p.click('#btnStop'); await ready(p);
  ok(beatInfo.shown && beatInfo.n === 3 && lit.has(0) && lit.has(1) && lit.has(2) && /100 beats per minute, 3 a bar: sing along to the lights \(nothing is heard or recorded from them\)/.test(beatInfo.text),
    `While recording, three lights keep the beat (lit in turn: ${[...lit].filter((x) => x >= 0).sort().join(',')})`);
  const kept = await p.evaluate(() => ({ beat: JSON.stringify(SongCatcher.cur.idea.beat), bpm: document.querySelector('#chBpm').value, beats: document.querySelector('#chBeats').value, info: document.querySelector('#chInfo').textContent }));
  ok(kept.beat === '{"bpm":100,"beats":3}' && kept.bpm === '100' && kept.beats === '3' && /100 beats per minute, the beat you sang to, with bars of 3 counted from the start of the recording/.test(kept.info),
    'The recording keeps its beat, and the chords use it: 100 BPM, bars of 3 from the start of the recording');
  // (v0.9.2, from the review) after a brief interruption (no sound for a moment, none recorded) the lights move back with the recording
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
  await p.click('#btnRecord'); await p.waitForTimeout(1200);
  await p.evaluate(() => { const a = SongCatcher.audio, r = a.resume; a.resume = () => Promise.resolve(); a.suspend(); setTimeout(() => { a.resume = r; a.resume(); }, 700); });
  await p.waitForTimeout(1600);
  const counted = await p.evaluate(() => { const r = SongCatcher.rec; return r.lastData - r.firstAt; }); // how far the lights have counted
  await p.click('#btnStop'); await ready(p);
  const drift = counted - (await p.evaluate(() => SongCatcher.cur.idea.duration)) * 1000; // against the sound actually recorded
  ok(Math.abs(drift) < 130 && /briefly interrupted once/.test(await p.textContent('#notice')), `After a brief interruption the beat lights follow the recorded sound (${Math.round(drift)} ms apart), not the clock`);
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  ok(await p.$eval('#recBeat', (x) => x.value) === '100' && await p.$eval('#recBeats', (x) => x.value) === '3', 'The chosen beat is remembered on the device');
  await p.selectOption('#recBeat', '0');
  ok(await p.$eval('#recBeatsWrap', (x) => x.hidden), 'Choosing None puts it away');
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
