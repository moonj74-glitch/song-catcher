// Song Catcher (SONG WRITERv11): low and high notes through the normal app, on an iPhone-sized screen in Chromium with
// a fake microphone playing a low E1, an A3 and a high C7 (not Safari, not a real voice): the live line while
// recording, the saved notes, the guitar tab's "?" for a note out of its reach (never moved), playback, a hand
// correction across Detect again and a reload, and MIDI and MusicXML exports. Runs its own server on port 8789.
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs');
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8789, URL = `http://localhost:${PORT}/`;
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

const ready = (p) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 30000 });
const SC = require('../song-catcher/detect.js');
// the fake microphone plays this file (and loops it): a low E1 (41 Hz), A3, and a high C7 (2093 Hz), sung-like tones
const SR = 48000, PLAN = [[0.3, null], [1.0, 28], [0.25, null], [0.8, 57], [0.25, null], [0.8, 96], [0.6, null]];
const WAV = path.join(require('os').tmpdir(), 'sc-range-low-high.wav');
{
  const total = PLAN.reduce((a, p) => a + p[0], 0), x = new Float32Array(Math.round(total * SR));
  let t0 = 0;
  for (const [dur, m] of PLAN) {
    if (m != null) {
      const f = 440 * Math.pow(2, (m - 69) / 12), n = Math.round(dur * SR), s0 = Math.round(t0 * SR); let ph = 0;
      for (let i = 0; i < n; i++) { const t = i / SR; ph += 2 * Math.PI * f / SR; let v = 0; [1, 0.5, 0.3, 0.2].forEach((h, k) => { if ((k + 1) * f < SR / 2) v += h * Math.sin((k + 1) * ph); }); x[s0 + i] = 0.3 * Math.min(1, t / 0.03, (dur - t) / 0.03) * v; }
    }
    t0 += dur;
  }
  fs.writeFileSync(WAV, Buffer.from(SC.encodeWav(SC.floatToInt16(x), SR)));
}

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + WAV, '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const p = await context.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(URL);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });

  // 1. the live line while recording names the low and the high notes
  await p.click('#btnRecord');
  const seen = new Set(), t0 = Date.now();
  while (Date.now() - t0 < 8200) { const n = await p.textContent('#recNote').catch(() => ''); if (n) seen.add(n.trim()); await p.waitForTimeout(60); }
  await p.click('#btnStop'); await ready(p); await p.waitForTimeout(500);
  ok(seen.has('E1') && seen.has('A3') && seen.has('C7'), `While recording, the live line names the low E1, the A3 and the high C7 (seen: ${[...seen].join(' ')})`);

  // 2. the saved notes have them, at their own octaves
  const st = () => p.evaluate(async () => { const i = SongCatcher.cur.idea, s = await SCCore.store.get('ideas', i.id), a = await SCCore.store.get('audio', i.id);
    return { midis: s.notes.map((n) => n.midi), notes: JSON.stringify(s.notes.map((n) => [n.start, n.end, n.midi, !!n.edited])), crc: SC.crc32(new Uint8Array(a.buf)), audioCrc: s.audioCrc }; });
  const s0 = await st();
  ok([28, 57, 96].every((m) => s0.midis.includes(m)) && s0.midis.every((m) => [28, 57, 96].includes(m)), `The saved notes are E1, A3 and C7, nothing transposed or dropped (${s0.midis.map((m) => SC.midiName(m)).join(' ')})`);

  // 2b. the summary under the notes says the range: lowest to highest, as found
  const rangeText = await p.textContent('#swRange');
  ok(/^E1 to C7, 5 octaves/.test(rangeText), `The summary under the notes gives the range: "${rangeText}"`);

  // 3. the guitar tab marks the E1 as out of reach but keeps the note (it is never moved to fit the guitar)
  const tab = await p.evaluate(() => document.querySelector('#tabWrap') ? document.querySelector('#tabWrap').textContent : document.body.textContent);
  ok(/\?/.test(tab) && (await st()).midis.includes(28), 'The tab shows the E1, below a guitar\'s low E, as "?" and the note itself stays E1');

  // 4. playback of both kinds runs without errors, and the recording is untouched
  await p.click('#pNotes'); await p.waitForTimeout(700); await p.click('#pStop').catch(async () => p.evaluate(() => SongCatcher.stopPlayback()));
  await p.click('#pOrig'); await p.waitForTimeout(700); await p.evaluate(() => SongCatcher.stopPlayback());

  // 5. a hand correction (the C7 moved down an octave) survives Detect again and a reload
  // (the grid is very tall with notes four octaves apart, so the C7 is chosen as a tap on it would choose it)
  await p.evaluate(() => { const n = SongCatcher.cur.idea.notes.find((x) => x.midi === 96); SongCatcher.cur.sel = n.id; });
  await p.evaluate(() => SongCatcher.act('octdown')); await p.waitForTimeout(800);
  const s1 = await st(), corrected = JSON.parse(s1.notes).filter((n) => n[3]);
  await p.click('#btnReanalyze'); await p.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 30000 }); await p.waitForTimeout(800);
  await p.reload(); await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#ideaList li button'); await ready(p); await p.waitForTimeout(300);
  const s2 = await st(), after = JSON.parse(s2.notes);
  ok(corrected.length === 1 && corrected[0][2] === 84 && corrected.every((c) => after.some((n) => JSON.stringify(n) === JSON.stringify(c))) && s2.midis.includes(28) && s2.crc === s0.crc && s2.audioCrc === s0.audioCrc,
    `A hand correction (C7 to C6) survives Detect again and a reload; the E1 is still there; the recording is byte for byte the same`);

  // 6. MIDI and MusicXML carry the low and high notes at their own octaves
  const grab = async (sel) => { const [d] = await Promise.all([p.waitForEvent('download'), p.click(sel)]); const f = path.join(require('os').tmpdir(), 'sc-range-' + d.suggestedFilename()); await d.saveAs(f); return fs.readFileSync(f); };
  const mid = await grab('#xMidi'), ons = [];
  for (let i = 0; i + 2 < mid.length; i++) if ((mid[i] & 0xf0) === 0x90 && mid[i + 2] > 0 && mid[i + 1] < 128) ons.push(mid[i + 1]);
  ok([28, 57, 84].every((m) => ons.includes(m)), `The MIDI file has the E1 (28), the A3 (57) and the corrected C6 (84) (note-ons: ${[...new Set(ons)].join(', ')})`);
  const xml = (await grab('#xXml')).toString('utf8');
  ok(/<step>E<\/step>(<alter>[^<]*<\/alter>)?<octave>1<\/octave>/.test(xml) && /<step>C<\/step>(<alter>[^<]*<\/alter>)?<octave>6<\/octave>/.test(xml), 'The MusicXML sheet music writes E in octave 1 and C in octave 6');
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'On a phone-sized screen nothing scrolls sideways with notes this far apart');
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close(); server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
