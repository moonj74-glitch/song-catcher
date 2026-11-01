// Song Catcher v0.8.2–v0.9.0: joining two captured ideas into a new one (a verse hum and a chorus hum):
// both recordings one after the other, all notes with their corrections and deletions moved along,
// and both originals untouched; then a beat to sing to while recording. Phone-sized screen. Runs its own server on port 8782. (Chromium with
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
