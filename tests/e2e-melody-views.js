// Song Catcher — melody-view suite (SONGv30 Phases B–D): the prominent note-name strip, the in-app
// staff notation and piano keyboard staying in step with the grid and the tab, tapping notes to hear
// them, corrections showing everywhere (detected vs checked-by-you), and the instrument selector for
// playback (with the General MIDI program in exported MIDI). Runs its own server on port 8785.
// Chromium with iPhone-13-sized emulation and synthetic audio is not a real iPhone; that stays open.
const { chromium, devices } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const SC = require('../song-catcher/detect.js');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-views');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8785, URL = `http://localhost:${PORT}/`;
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
const idb = (p, fn, arg) => p.evaluate(`(async () => {
  const d = await new Promise((r, j) => { const q = indexedDB.open('song-catcher'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
  const R = (q) => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const all = (s) => R(d.transaction(s).objectStore(s).getAll());
  const get = (s, k) => R(d.transaction(s).objectStore(s).get(k));
  try { return await (${fn.toString()})(d, ${JSON.stringify(arg === undefined ? null : arg)}, all, get, R); } finally { d.close(); }
})()`);
async function grab(p, click, name) {
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), click()]);
  const file = path.join(OUT, name || d.suggestedFilename());
  await d.saveAs(file);
  return file;
}

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'],
  });
  const phone = Object.assign({}, devices['iPhone 13'], { permissions: ['microphone'], acceptDownloads: true });

  /* ---------------- 1. the note-name strip, staff and keyboard on an iPhone-sized screen ---------------- */
  section('1. Prominent note names, staff and piano, in step with the grid (iPhone-sized screen)');
  let { context, page: p } = await openApp(browser, phone);
  await p.setInputFiles('#fileAudio', MARY);
  await ready(p);
  const strip = await p.evaluate(() => {
    const chips = [...document.querySelectorAll('#melodyStrip .mchip')];
    const cs = getComputedStyle(chips[0]);
    return {
      n: chips.length,
      names: chips.map((c) => c.textContent),
      classes: chips.map((c) => c.className),
      fontSize: parseFloat(cs.fontSize), minW: parseFloat(cs.minWidth),
      notes: SongCatcher.cur.idea.notes.map((x) => [x.midi, x.start, x.end, !!x.edited]),
      stripVisible: document.querySelector('#melodyCard').getBoundingClientRect().height > 60,
    };
  });
  ok(strip.n === strip.notes.length && strip.n > 0, `The strip shows one chip per note (${strip.n} chips for ${strip.notes.length} notes)`);
  ok(strip.names.join(' ') === strip.notes.map((x) => SC.midiName(x[0])).join(' '), `Chips name the notes in order: ${strip.names.join(' – ')}`);
  ok(strip.notes.every((x, i) => i === 0 || strip.notes[i - 1][1] <= x[1]), 'Chips are in chronological order');
  ok(strip.classes.every((c) => /\bdet\b/.test(c)) && !strip.classes.some((c) => /\bchk\b/.test(c)), 'Freshly detected notes are marked "detected", not "checked by you"');
  ok(strip.fontSize >= 22 && strip.minW >= 48, `Note names are large and tappable on a phone screen (${strip.fontSize}px font, ${strip.minW}px min width)`);
  ok(strip.stripVisible, 'The melody card is a prominent block at the top of the editor');

  // tap a chip: selects the note (same as tapping it on the grid)
  await p.click('#melodyStrip .mchip[data-i="2"]');
  ok(await p.evaluate(() => SongCatcher.cur.sel === SongCatcher.cur.idea.notes[2].id), 'Tapping a note name selects that note');
  ok(await p.evaluate(() => document.querySelector('#melodyStrip .mchip[data-i="2"]').classList.contains('sel')), 'The selected note is clearly marked in the strip');

  // the staff: one group per note, heads at the right pitch position, note named above, ledger lines below the staff
  const sheet = await p.evaluate(() => {
    const gs = [...document.querySelectorAll('#sheet g[data-i]')];
    const L = matchMedia('(pointer: coarse)').matches ? 18 : 16;
    const LSTEP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
    const dOf = (m) => 7 * Math.floor(m / 12) + LSTEP[m % 12];
    const ns = SongCatcher.cur.idea.notes;
    const iE4 = ns.findIndex((n) => n.midi === 64), iC4 = ns.findIndex((n) => n.midi === 60);
    const cy = (i) => +gs[i].querySelector('.head').getAttribute('cy');
    const lowest = ns.reduce((a, b) => (b.midi < a.midi ? b : a));
    const gl = gs[ns.indexOf(lowest)];
    return {
      n: gs.length, names: gs.map((g) => g.querySelector('.lbl').textContent),
      headOk: iE4 >= 0 && iC4 >= 0 ? Math.abs((cy(iC4) - cy(iE4)) - (dOf(64) - dOf(60)) * (L / 2)) < 0.6 : false,
      ledgerLines: gl.querySelectorAll('line').length,
      lowestBelowStaff: dOf(lowest.midi) < dOf(64),
      w: +document.querySelector('#sheet').getAttribute('width'),
      scrollW: document.querySelector('#sheetSpace').style.width,
    };
  });
  ok(sheet.n === strip.n, `The staff draws one note per note of the melody (${sheet.n})`);
  ok(sheet.names.join(' ') === strip.names.join(' '), `Each note is named above its head on the staff: ${sheet.names.join(' ')}`);
  ok(sheet.headOk, 'Note heads sit at correct staff pitch positions (a third = one staff space)');
  ok(sheet.lowestBelowStaff && sheet.ledgerLines >= 1, `A note below the staff (${SC.midiName(Math.min(...strip.notes.map((x) => x[0])))} for this tune) gets its ledger line${sheet.ledgerLines > 1 ? 's' : ''}`);
  ok(Math.abs(sheet.w - parseFloat(sheet.scrollW)) < 1, `The staff is as wide as the note grid space, so it scrolls with it (${sheet.w}px)`);

  // the piano keyboard: keys across the melody's range, melody pitches marked
  const keys = await p.evaluate(() => {
    const gs = [...document.querySelectorAll('#keys g[data-m]')];
    const ns = SongCatcher.cur.idea.notes;
    return { n: gs.length, marked: gs.filter((g) => g.classList.contains('has')).map((g) => +g.dataset.m), ms: [...new Set(ns.map((x) => x.midi))].sort((a, b) => a - b) };
  });
  ok(keys.n > 0 && keys.marked.sort((a, b) => a - b).join() === keys.ms.join(), `The piano shows the melody's range and marks the keys holding notes: ${keys.ms.map((m) => SC.midiName(m)).join(', ')}`);
  // tap a marked key: selects the first note on that pitch
  await p.click(`#keys g[data-m="${keys.ms[0]}"]`);
  ok(await p.evaluate((m) => { const n = SongCatcher.cur.idea.notes.find((x) => x.midi === m); return SongCatcher.cur.sel === (n && n.id); }, keys.ms[0]), 'Tapping a piano key selects the melody note on that pitch (and plays it)');

  // a correction shows in the strip, the staff, the keyboard and the grid at once, and keeps the original detection
  const before = await p.evaluate(() => ({ crc: SongCatcher.cur.idea.audioCrc, span: SongCatcher.cur.idea.notes[2].span && SongCatcher.cur.idea.notes[2].span.slice(), midi: SongCatcher.cur.idea.notes[2].midi }));
  await p.click('#melodyStrip .mchip[data-i="2"]');
  await p.click('#notebar button[data-act="up"]');
  const after = await p.evaluate(() => {
    const n = SongCatcher.cur.idea.notes[2];
    return {
      crc: SongCatcher.cur.idea.audioCrc, span: n.span && n.span.slice(), midi: n.midi, edited: !!n.edited,
      chip: document.querySelector('#melodyStrip .mchip[data-i="2"]').textContent + '|' + document.querySelector('#melodyStrip .mchip[data-i="2"]').className,
      staff: document.querySelector('#sheet g[data-i="2"] .lbl').textContent,
      selInfo: document.querySelector('#selInfo').textContent,
    };
  });
  ok(after.midi === before.midi + 1 && after.edited, 'The half-step button corrects the note (+1 semitone, marked edited)');
  ok(after.chip.startsWith(SC.midiName(before.midi + 1)) && /\bchk\b/.test(after.chip), `The strip shows the corrected name and "checked by you": ${after.chip}`);
  ok(after.staff === SC.midiName(before.midi + 1), 'The staff label follows the correction');
  const acc = await p.evaluate(() => { const g = document.querySelector('#sheet g[data-i="2"]'); const a = g && g.querySelector('.acc'); return a ? a.textContent : ''; });
  ok(acc === '♯', `The corrected note (${SC.midiName(before.midi + 1)}) gets its sharp sign written before the head on the staff ("${acc}")`);
  ok(after.selInfo.includes('checked by you'), 'The note bar says "checked by you"');
  ok(JSON.stringify(after.span) === JSON.stringify(before.span) && after.crc === before.crc, 'The original detection span and the recording are untouched by the correction');

  // playback: the playing note is highlighted in the strip, the staff, the keyboard and the grid
  await p.click('#pNotes');
  await p.waitForFunction(() => document.querySelector('#melodyStrip .mchip.playing, #sheet g.playing, #keys g.playing'), null, { timeout: 8000 });
  const hl = await p.evaluate(() => ({
    strip: [...document.querySelectorAll('#melodyStrip .mchip')].findIndex((c) => c.classList.contains('playing')),
    stripName: ([...document.querySelectorAll('#melodyStrip .mchip')].find((c) => c.classList.contains('playing')) || { textContent: '' }).textContent,
    sheet: [...document.querySelectorAll('#sheet g[data-i]')].findIndex((g) => g.classList.contains('playing')),
    key: +([...document.querySelectorAll('#keys g[data-m]')].find((g) => g.classList.contains('playing')) || { dataset: { m: '-1' } }).dataset.m,
  }));
  ok(hl.strip >= 0 && hl.strip === hl.sheet, `The same note is highlighted in the strip and on the staff while playing (index ${hl.strip})`);
  ok(hl.key >= 0 && SC.midiName(hl.key) === hl.stripName, `The piano key for the playing note is highlighted too (${hl.stripName})`);
  await p.click('#pStop');
  await p.waitForTimeout(300);
  ok(await p.evaluate(() => !document.querySelector('#melodyStrip .mchip.playing, #sheet g.playing, #keys g.playing')), 'Highlights clear when playback stops');
  ok(p.errors.length === 0, 'No script errors in the melody views' + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));

  /* ---------------- 2. instrument selector for playback, MIDI program, persistence ---------------- */
  section('2. Instrument choices for playback, General MIDI in the export, setting kept');
  const sel = await p.evaluate(() => [...document.querySelectorAll('#instr option')].map((o) => o.value));
  ok(sel.join() === 'basic,piano,guitar,trumpet,flute', `The sound menu offers basic, piano, acoustic guitar, trumpet and flute (${sel.join(', ')})`);
  const crc0 = await p.evaluate(() => SongCatcher.cur.idea.audioCrc);
  // direct voice check: tapping a note plays it with the chosen sound; watch the oscillators started
  for (const [name, test] of [
    ['trumpet', (t) => t.includes('sawtooth')],
    ['flute', (t) => t.length > 0 && t.every((x) => x === 'sine')],
    ['piano', (t) => t.includes('triangle') && t.length >= 4],
    ['guitar', (t) => t.includes('triangle') && t.length >= 4],
    ['basic', (t) => t.length === 2 && t.includes('triangle') && t.includes('sine')],
  ]) {
    await p.selectOption('#instr', name);
    const types = await p.evaluate(() => {
      const seen = [];
      const OC = window.OscillatorNode;
      const origStart = OC.prototype.start;
      OC.prototype.start = function (...a) { seen.push(this.type); return origStart.apply(this, a); };
      document.querySelector('#melodyStrip .mchip[data-i="0"]').click(); // tapping a note plays it with the chosen sound
      OC.prototype.start = origStart;
      return seen;
    });
    ok(test(types), `Sound "${name}" synthesizes its own voice (${types.length} oscillator${types.length > 1 ? 's' : ''}: ${[...new Set(types)].join(',')})`);
  }
  // (Claude, SONG REVIEWv3) the sound actually produced: each instrument rendered offline through Web Audio, peak measured.
  // The note's level (0.20) must be applied once: the output peaks near 0.20 (the partials share out a level of 1),
  // not near 0.04 (0.20 squared, the level applied twice). Every instrument within a factor of two of the others.
  const peaks = await p.evaluate(async () => {
    const out = {};
    for (const name of ['basic', 'piano', 'guitar', 'trumpet', 'flute']) {
      const oc = new OfflineAudioContext(1, 48000, 48000);
      SongCatcher.voiceNote(oc, 69, 0.05, 0.6, 0.2, name);
      const buf = await oc.startRendering(), d = buf.getChannelData(0);
      let pk = 0; for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > pk) pk = v; }
      out[name] = +pk.toFixed(4);
    }
    return out;
  });
  const pv = Object.values(peaks);
  ok(pv.every((v) => v > 0.1 && v <= 0.21) && Math.max(...pv) / Math.min(...pv) < 2, `Each sound plays at the note's level, applied once (rendered peaks for a 0.20 note: ${JSON.stringify(peaks)})`);
  // (Claude, SONG REVIEWv3) the five staff lines stay inside the picture for low, middle and high melodies
  const staffFor = async (midis) => p.evaluate(async (ms) => {
    const i = SongCatcher.cur.idea, keep = i.notes;
    i.notes = ms.map((m, k) => ({ id: 'st' + k, start: 0.3 + k * 0.5, end: 0.7 + k * 0.5, midi: m, span: [0.3 + k * 0.5, 0.7 + k * 0.5] }));
    const z = document.querySelector('#zoom'); z.dispatchEvent(new Event('input'));
    await new Promise((r) => requestAnimationFrame(() => r()));
    const svg = document.querySelector('#sheet'), h = +svg.getAttribute('height');
    const lines = [...svg.querySelectorAll('line[stroke-width="1.1"]')].map((l) => +l.getAttribute('y1'));
    const accs = [...svg.querySelectorAll('text.acc')].map((t) => t.textContent).join('');
    i.notes = keep; z.dispatchEvent(new Event('input'));
    return { h, lines, accs };
  }, midis);
  for (const [label, ms] of [['around C3', [48, 50, 52, 50, 48]], ['around G3', [55, 57, 59, 57, 55]], ['around C4', [60, 62, 64, 62, 60]], ['high, around C6', [84, 86, 88, 86, 84]]]) {
    const st = await staffFor(ms);
    ok(st.lines.length === 5 && st.lines.every((yv) => yv >= 0 && yv <= st.h), `A melody ${label}: all five staff lines are inside the picture (lines at ${st.lines.map((v) => Math.round(v)).join(', ')} of ${st.h})`);
  }
  // accidentals only when a staff position changes: C C# C# C C (one sharp, then one natural)
  const accSt = await staffFor([60, 61, 61, 60, 60]);
  ok(accSt.accs === "♯♮", `Accidentals are drawn only when they change, not repeated (C C♯ C♯ C C gives "${accSt.accs}")`);
  // the chosen sound is kept on this device
  await p.selectOption('#instr', 'trumpet');
  // (the choice is saved in the background: wait until it is stored before reloading, or a busy machine can reload
  //  first; found by Vibe's review of PR #7, where it failed once under full-suite load)
  await p.waitForFunction(async () => ((await SCCore.store.get('settings', 'instr')) || {}).value === 'trumpet', null, { timeout: 10000 });
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  ok(await p.evaluate(() => document.querySelector('#instr').value) === 'trumpet', 'The chosen sound is remembered after a reload');
  await p.click('#ideaList li button');
  await ready(p);
  ok(await p.evaluate(() => SongCatcher.cur.idea.audioCrc) === crc0, 'Playing with different sounds never touches the original recording');
  // MIDI export carries the matching General MIDI program
  const midi = await grab(p, () => p.click('#xMidi'), 'flute.mid');
  const mb = fs.readFileSync(midi);
  const ci = mb.indexOf(0xc0);
  ok(ci > 0 && mb[ci + 1] === 56, `The MIDI export carries the trumpet's General MIDI program (0xC0 ${mb[ci + 1]}, GM 56)`);
  await p.selectOption('#instr', 'flute');
  const midi2 = await grab(p, () => p.click('#xMidi'), 'flute2.mid');
  const mb2 = fs.readFileSync(midi2);
  const ci2 = mb2.indexOf(0xc0);
  ok(ci2 > 0 && mb2[ci2 + 1] === 73, `Changing the sound changes the MIDI program (flute = GM 73, byte ${mb2[ci2 + 1]})`);
  ok(p.errors.length === 0, 'No script errors in the instrument tests' + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));
  await context.close();

  await browser.close();
  server.close();
  console.log('\nNOTE: Chromium with iPhone-13-sized emulation and synthetic audio; real iPhone Safari and real playback sound remain open acceptance steps.');
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
