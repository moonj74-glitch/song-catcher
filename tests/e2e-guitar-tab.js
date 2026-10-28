// Song Catcher v0.6.4: the guitar tab and fretboard when the octave changes, through "Guitar plays"
// and through a note's own octave buttons. Fingerings move to valid positions (frets up to 24),
// a note the guitar cannot reach keeps its column with the pitch it would need and an explanation,
// and nothing about the recording changes. Phone-sized screen. Runs its own server on port 8777.
// (Chromium with a fake microphone, not Safari.)
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-guitar-tab');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8777, URL = `http://localhost:${PORT}/`;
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
// What the tab and fretboard show now
const view = (p) => p.evaluate(() => {
  const cols = [...document.querySelectorAll('#tab rect[data-i]')].length;
  const tab = [...document.querySelectorAll('#tab text')].filter((t) => /^(\d+|\?)$/.test(t.textContent)).map((t) => t.textContent).join(' ');
  const under = [...document.querySelectorAll('#tab g.tab-out text')].filter((t) => t.textContent !== '?').map((t) => t.textContent).join(' ');
  const focus = document.querySelector('#fretFocus circle');
  const sc = document.querySelector('#fretScroll');
  const fx = focus ? +focus.getAttribute('cx') : null;
  return {
    mode: SongCatcher.cur.idea.octaveMode, notes: SongCatcher.cur.idea.notes.map((n) => SC.midiName(n.midi)).join(' '), cols, tab, under,
    dots: document.querySelectorAll('#fret circle').length - document.querySelectorAll('#fretFocus circle').length,
    focus: focus ? { x: fx, dashed: !!focus.getAttribute('stroke-dasharray'), label: (document.querySelector('#fretFocus text') || {}).textContent } : null,
    focusInView: fx == null ? null : fx >= sc.scrollLeft && fx <= sc.scrollLeft + sc.clientWidth,
    fretNote: document.querySelector('#fretSay').textContent, warn: document.querySelector('#fretSay').classList.contains('warn') && !document.querySelector('#fretSay').hidden,
    board: document.querySelector('#fretNote').textContent,
    sel: SongCatcher.cur.sel,
  };
});
const timing = (p) => p.evaluate(() => JSON.stringify(SongCatcher.cur.idea.notes.map((n) => [n.id, n.start, n.end])));
const audioCrc = (p) => p.evaluate(async () => { const a = await SCCore.store.get('audio', SongCatcher.cur.idea.id); return SC.crc32(new Uint8Array(a.buf)); });
const pick = async (p, i) => { await p.click(`#tab rect[data-i="${i}"]`); await p.waitForTimeout(120); };
const setting = async (p, v) => { await p.selectOption('#octave', v); await p.waitForTimeout(150); };
const noteAct = async (p, a) => { await p.click(`#notebar [data-act="${a}"]`); await p.waitForTimeout(150); };

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 390, height: 844 } });
  const p = await context.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(URL);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#btnRecord');
  await p.waitForTimeout(3000);
  await p.click('#btnStop');
  await ready(p);
  const start = await view(p), times0 = await timing(p), crc0 = await audioCrc(p);
  ok(start.notes === 'E4 D4 C4 D4 E4 E4' && start.tab === '0 3 1 3 0 0', `Recorded: ${start.notes}; tab ${start.tab}`);
  const fretNums = await p.$$eval('#fret text', (t) => t.map((x) => x.textContent));
  ok(fretNums.includes('24') && /frets 0–24 \(a full 24-fret neck\)/.test(start.board) && /Most acoustic guitars have about 20 frets/.test(start.board),
    'The fretboard is drawn to the 24th fret and labelled as a full 24-fret neck, with a note about acoustic guitars');

  // 1. "Guitar plays": playable shifts move to valid positions, frets 16-24 included
  await pick(p, 0);
  await setting(p, '1');
  let v = await view(p);
  ok(v.tab === '12 10 8 10 12 12' && v.dots === 3 && v.focus && !v.focus.dashed,
    `1 octave higher: every note moves up the neck (${v.tab}) and the chosen note stays marked on the fretboard`);
  await setting(p, '2');
  v = await view(p);
  ok(v.tab === '24 22 20 22 24 24' && v.dots === 3 && v.cols === 6, `2 octaves higher: frets 20 to 24 on the high E string (${v.tab}); before v0.6.4 every note here became "?" and the fretboard was empty`);
  ok(v.focus && !v.focus.dashed && v.focusInView && /E4 \(played as E6\): high E string, fret 24\./.test(v.fretNote),
    `The chosen note is marked at fret 24, scrolled into view on a phone-sized screen, and named beside the board: "${v.fretNote.split('.')[0]}."`);

  // 2. a mixed melody: some notes out of reach, the rest placed; nothing removed
  await pick(p, 1);
  await setting(p, '-2');
  v = await view(p);
  ok(v.tab === '0 ? ? ? 0 0' && v.cols === 6 && v.under === 'D2 C2 D2', `2 octaves lower: E4 → open low E; D4 and C4 keep their columns as ?, with the pitch the guitar would need underneath (${v.under})`);
  ok(v.focus && v.focus.dashed && v.focus.label === 'D2' && v.focusInView && v.warn &&
    /D4 would be D2 on the guitar at this setting \(2 octaves lower\): lower than the open low E string \(E2\)/.test(v.fretNote) && /kept as it is/.test(v.fretNote) && /Choosing “1 octave lower” under Guitar plays would place it/.test(v.fretNote),
    `The chosen out-of-reach note stays visible beside the fretboard (dashed, labelled D2) with the reason and the nearest setting that would place it` + (v.focus && v.focus.dashed && v.warn ? '' : ' ' + JSON.stringify(v)));
  const tabNote = await p.textContent('#tabNote');
  ok(/3 notes \(D4, C4\) are shown as \?, with the pitch the guitar would need underneath/.test(tabNote) && /from the open low E string to the 24th fret/.test(tabNote), 'The note above the tab names them and gives the 24-fret range');
  ok(await p.evaluate(() => SongCatcher.cur.idea.notes.map((n) => n.midi).join()) === '64,62,60,62,64,64', 'Changing "Guitar plays" never changes a note itself');

  // 3. back to the original setting: the same tab as at the start
  await setting(p, '0');
  v = await view(p);
  const asSung = v.tab;
  await setting(p, 'auto');
  const back = await view(p);
  ok(asSung === start.tab && back.tab === start.tab && back.mode === 'auto' && !back.warn, `Back to "As sung" and then "Automatic": the same tab as at the start (${back.tab})`);

  // 4. a note's own octave buttons correct the note itself; its fingering follows it
  await setting(p, '0');
  await pick(p, 0);
  const sel0 = (await view(p)).sel;
  await noteAct(p, 'octup');
  const e5 = await view(p);
  await noteAct(p, 'octup');
  const e6 = await view(p);
  ok(e5.notes.startsWith('E5 ') && e6.notes.startsWith('E6 ') && e6.tab.split(' ')[0] === '24' && e6.focus && !e6.focus.dashed && e6.focusInView && e6.sel === sel0,
    `Up an octave twice: E4 → E5 → E6, its fingering moves to fret 24 and stays chosen and in view (tab ${e5.tab} → ${e6.tab})`);
  await noteAct(p, 'octup');
  const e7 = await view(p);
  const edited = await p.evaluate(() => SongCatcher.cur.idea.notes[0].edited);
  ok(e7.notes.startsWith('E7 ') && e7.tab.split(' ')[0] === '?' && e7.under === 'E7' && e7.cols === 6 && e7.focus && e7.focus.dashed && e7.sel === sel0 && edited &&
    /higher than the 24th fret of the high E string \(E6\)/.test(e7.fretNote) && /Choosing “1 octave lower” under Guitar plays would place it/.test(e7.fretNote),
    'Once more to E7: the note is kept (marked checked), its column shows ? with E7 underneath, and beside the board it says why and what would place it');

  // 5. undo and redo bring the fingering back and keep the note chosen
  await noteAct(p, 'undo');
  const u1 = await view(p);
  await noteAct(p, 'undo'); await noteAct(p, 'undo');
  const u3 = await view(p);
  ok(u1.notes.startsWith('E6 ') && u1.tab.split(' ')[0] === '24' && u1.sel === sel0 && u3.notes.startsWith('E4 ') && u3.tab === start.tab && u3.sel === sel0 && u3.focus && !u3.focus.dashed,
    `Undo: E7 → E6 (fret 24) → E4 (the original tab ${u3.tab}), with the note still chosen and marked`);
  await noteAct(p, 'redo'); await noteAct(p, 'redo');
  const r2 = await view(p);
  ok(r2.notes.startsWith('E6 ') && r2.tab.split(' ')[0] === '24' && r2.sel === sel0, 'Redo twice: back to E6 at fret 24');

  // 6. the recording and the timing never change
  ok(await timing(p) === times0 && await audioCrc(p) === crc0, 'Through all of this the recording is unchanged byte for byte and every note keeps its start and end');

  // 7. the text tab explains a ? too
  await setting(p, '2'); // E6 sung would be E8: out of reach; the rest fits at frets 20-24
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#xTab')]);
  const file = path.join(OUT, 'tab.txt');
  await dl.saveAs(file);
  const txt = fs.readFileSync(file, 'utf8');
  ok(/\? = not playable in standard tuning within 24 frets at this octave setting: E6 would be E8, above the 24th fret of the high E string \(E6\)\. The notes themselves are unchanged\./.test(txt) && /e\|\?/.test(txt) && /22/.test(txt),
    'The exported text tab marks the out-of-reach note with ? and explains it at the bottom');

  // 8. closing and reopening keeps the setting, the corrected note and the same tab
  const before = await view(p);
  await p.waitForFunction(() => /Saved on this device/.test(document.querySelector('#saveState').textContent), null, { timeout: 5000 });
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#ideaList li button');
  await p.waitForSelector('#edit:not([hidden])');
  await p.waitForTimeout(300);
  const after = await view(p);
  ok(after.mode === '2' && after.notes === before.notes && after.tab === before.tab && after.under === before.under, `After closing and reopening: "2 octaves higher" is still chosen, the corrected E6 is still there, and the tab is the same (${after.tab}; under the ?: ${after.under})`);
  await p.screenshot({ path: path.join(OUT, 'guitar-tab.png'), fullPage: true });
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
