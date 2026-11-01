// Song Catcher v0.6.4-0.6.5: the guitar tab and fretboard when the octave changes, through "Guitar
// plays" and through a note's own octave buttons. Fingerings move to valid positions (frets up to 24);
// Automatic and every "Guitar plays" choice are judged against the whole melody, so a choice that
// would turn playable notes into ? cannot be made, and a saved one can be repaired with "Fit melody
// to guitar"; a note no setting can reach keeps its column with the pitch it would need and an
// explanation; nothing about the recording changes. Phone-sized screen. Runs its own server on port
// 8777. (Chromium with a fake microphone, not Safari.)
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
    choice: document.querySelector('#octave').value,
    options: [...document.querySelectorAll('#octave option')].map((o) => (o.disabled ? 'x ' : '') + o.textContent),
    why: document.querySelector('#octaveWhy').hidden ? '' : document.querySelector('#octaveWhy').textContent,
    fit: document.querySelector('#fitBox').hidden ? '' : document.querySelector('#fitSay').textContent,
  };
});
const timing = (p) => p.evaluate(() => JSON.stringify(SongCatcher.cur.idea.notes.map((n) => [n.id, n.start, n.end])));
const audioCrc = (p) => p.evaluate(async () => { const a = await SCCore.store.get('audio', SongCatcher.cur.idea.id); return SC.crc32(new Uint8Array(a.buf)); });
const pick = async (p, i) => { await p.click(`#tab rect[data-i="${i}"]`); await p.waitForTimeout(120); };
const setting = async (p, v) => { await p.selectOption('#octave', v); await p.waitForTimeout(150); };
const noteAct = async (p, a) => { await p.click(`#notebar [data-act="${a}"]`); await p.waitForTimeout(150); };
const savedNow = (p) => p.waitForFunction(() => /Saved on this device/.test(document.querySelector('#saveState').textContent), null, { timeout: 5000 });
// Puts notes and a Guitar plays setting into the saved idea, as an earlier version could have saved
// them, then closes and reopens the app on it.
async function savedAs(p, mids, mode) {
  await savedNow(p);
  await p.evaluate(async ({ mids, mode }) => {
    const i = SongCatcher.cur.idea;
    if (mids) i.notes.forEach((n, j) => { n.midi = mids[j]; });
    if (mode != null) i.octaveMode = mode;
    await SCCore.store.put('ideas', i);
  }, { mids, mode });
  await reopen(p);
}
async function reopen(p) {
  await savedNow(p); // as a person would see "Saved on this device" before closing
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#ideaList li button');
  await p.waitForSelector('#edit:not([hidden])');
  await p.waitForTimeout(300);
}
async function exportTab(p, name) {
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#xTab')]);
  const file = path.join(OUT, name);
  await dl.saveAs(file);
  return fs.readFileSync(file, 'utf8');
}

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
  // The test microphone loops "Mary had a little lamb"; depending on timing 3 seconds hold 6 or 7 notes.
  // Keep the first six (E4 D4 C4 D4 E4 E4) so every check below starts from the same melody.
  if (await p.evaluate(() => SongCatcher.cur.idea.notes.length) > 6) {
    await savedNow(p);
    await p.evaluate(async () => { const i = SongCatcher.cur.idea; i.notes = i.notes.slice(0, 6); await SCCore.store.put('ideas', i); });
    await reopen(p);
  }
  const start = await view(p), times0 = await timing(p), crc0 = await audioCrc(p);
  ok(start.notes === 'E4 D4 C4 D4 E4 E4' && start.tab === '0 3 1 3 0 0', `Recorded: ${start.notes}; tab ${start.tab}`);
  const fretNums = await p.$$eval('#fret text', (t) => t.map((x) => x.textContent));
  ok(fretNums.includes('24') && /frets 0–24 \(a full 24-fret neck\)/.test(start.board) && /Most acoustic guitars have about 20 frets/.test(start.board),
    'The fretboard is drawn to the 24th fret and labelled as a full 24-fret neck, with a note about acoustic guitars');

  // 1. valid "Guitar plays" choices visibly move the fingerings, frets 16-24 included
  await pick(p, 0);
  await setting(p, '1');
  let v = await view(p);
  ok(v.tab === '12 10 8 10 12 12' && v.dots === 3 && v.focus && !v.focus.dashed,
    `1 octave higher: every note moves up the neck (${v.tab}) and the chosen note stays marked on the fretboard`);
  await setting(p, '2');
  v = await view(p);
  ok(v.tab === '24 22 20 22 24 24' && v.dots === 3 && v.cols === 6, `2 octaves higher: frets 20 to 24 on the high E string (${v.tab})`);
  ok(v.focus && !v.focus.dashed && v.focusInView && /E4 \(played as E6\): high E string, fret 24\./.test(v.fretNote),
    `The chosen note is marked at fret 24, scrolled into view on a phone-sized screen, and named beside the board: "${v.fretNote.split('.')[0]}."`);
  await setting(p, '-1');
  v = await view(p);
  ok(v.tab === '2 0 3 0 2 2' && !v.fit, `1 octave lower: the fingerings move down to the open strings (${v.tab})`);

  // 2. a choice that would lose notes cannot replace a playable tab
  ok(v.options.includes('x 2 octaves lower (3 notes would not fit)') && v.options.filter((o) => o.startsWith('x ')).length === 1 &&
    /Not available for this melody, because notes would have no guitar position: “2 octaves lower”: D4, C4 would be below the open low E string\./.test(v.why),
    `The dropdown is checked against the whole melody: only “2 octaves lower” is unavailable, and beside the control it says why (${v.options.join(' | ')})`);
  await p.evaluate(() => { const s = document.querySelector('#octave'); s.value = '-2'; s.dispatchEvent(new Event('change')); }); // a browser that lets a disabled choice through
  await p.waitForTimeout(200);
  const refused = await view(p), refusedMsg = await p.textContent('#notice');
  ok(refused.mode === '-1' && refused.choice === '-1' && refused.tab === '2 0 3 0 2 2' && /“2 octaves lower” would leave 3 notes without a guitar position, so the tab was not changed/.test(refusedMsg),
    `Even if “2 octaves lower” gets through, it is refused and the playable tab stays (${refused.tab})`);
  ok(await p.evaluate(() => SongCatcher.cur.idea.notes.map((n) => n.midi).join()) === '64,62,60,62,64,64', 'Changing "Guitar plays" never changes a note itself');

  // 3. back to the original setting: the same tab as at the start
  await setting(p, '0');
  const asSung = (await view(p)).tab;
  await setting(p, 'auto');
  const back = await view(p);
  ok(asSung === start.tab && back.tab === start.tab && back.mode === 'auto' && !back.fit, `Back to "As sung" and then "Automatic": the same tab as at the start (${back.tab})`);

  // 4. a setting saved by an earlier version that leaves notes as ?: shown honestly, then repaired
  await savedAs(p, null, '-2');
  v = await view(p);
  ok(v.mode === '-2' && v.choice === '-2' && v.tab === '0 ? ? ? 0 0' && v.cols === 6 && v.under === 'D2 C2 D2' &&
    /“2 octaves lower” leaves 3 notes \(D4, C4\) without a guitar position\. “1 octave lower” places every note\./.test(v.fit),
    `Reopened with a saved “2 octaves lower”: the ? notes keep their columns (pitches needed: ${v.under}) and “Fit melody to guitar” is offered: "${v.fit}"`);
  const wide = await p.evaluate(() => ({ page: document.documentElement.scrollWidth, view: document.documentElement.clientWidth, sel: document.querySelector('#octave').getBoundingClientRect().right }));
  ok(wide.page <= wide.view && wide.sel <= wide.view, `On a phone-sized screen the long choice "2 octaves lower (3 notes would not fit)" does not widen the page (${wide.page} of ${wide.view} px)`);
  await pick(p, 1);
  v = await view(p);
  ok(v.focus && v.focus.dashed && v.focus.label === 'D2' && v.focusInView && v.warn &&
    /D4 would be D2 on the guitar at this setting \(2 octaves lower\): lower than the open low E string \(E2\)/.test(v.fretNote) && /Choosing “1 octave lower” under Guitar plays would place it/.test(v.fretNote),
    'A chosen ? note stays visible beside the fretboard (dashed, labelled D2) with the reason');
  await p.click('#btnFit');
  await p.waitForTimeout(200);
  v = await view(p);
  const fitMsg = await p.textContent('#notice');
  ok(v.mode === '-1' && v.choice === '-1' && v.tab === '2 0 3 0 2 2' && !v.fit && v.focus && !v.focus.dashed && /D4 \(played as D3\): D string, open\./.test(v.fretNote) &&
    /Guitar plays is now “1 octave lower”: all 6 notes have a guitar position\./.test(fitMsg),
    `“Fit melody to guitar” sets “1 octave lower” and the dropdown, tab and fretboard change together (${v.tab}; ${v.fretNote.split('.')[0]})`);
  await reopen(p);
  v = await view(p);
  ok(v.mode === '-1' && v.choice === '-1' && v.tab === '2 0 3 0 2 2' && !v.fit, 'Reopened after the repair: still “1 octave lower”, every note placed');
  await setting(p, 'auto');

  // 5. a note's own octave buttons correct the note itself; Undo and Redo work as before
  await setting(p, '0');
  await pick(p, 0);
  const sel0 = (await view(p)).sel;
  await noteAct(p, 'octup');
  const e5 = await view(p);
  await noteAct(p, 'octup');
  const e6 = await view(p);
  ok(e5.notes.startsWith('E5 ') && e6.notes.startsWith('E6 ') && e6.tab.split(' ')[0] === '24' && e6.focus && !e6.focus.dashed && e6.focusInView && e6.sel === sel0 && !e6.fit,
    `Up an octave twice: E4 → E5 → E6, its fingering moves to fret 24 and stays chosen and in view (tab ${e5.tab} → ${e6.tab})`);
  await noteAct(p, 'octup');
  const e7 = await view(p);
  const edited = await p.evaluate(() => SongCatcher.cur.idea.notes[0].edited);
  ok(e7.notes.startsWith('E7 ') && e7.tab.split(' ')[0] === '?' && e7.under === 'E7' && e7.cols === 6 && e7.focus && e7.focus.dashed && e7.sel === sel0 && edited && e7.mode === '0' &&
    /higher than the 24th fret of the high E string \(E6\)/.test(e7.fretNote) && /“As sung” leaves 1 note \(E7\) without a guitar position\. “1 octave lower” places every note\./.test(e7.fit),
    'Once more to E7: the note is corrected (marked checked), "Guitar plays" is not changed behind your back, the ? is explained and the fit is offered');
  await noteAct(p, 'undo');
  const u1 = await view(p);
  await noteAct(p, 'undo'); await noteAct(p, 'undo');
  const u3 = await view(p);
  ok(u1.notes.startsWith('E6 ') && u1.tab.split(' ')[0] === '24' && !u1.fit && u1.sel === sel0 && u3.notes.startsWith('E4 ') && u3.tab === start.tab && u3.sel === sel0 && u3.focus && !u3.focus.dashed,
    `Undo: E7 → E6 (fret 24, nothing to fit) → E4 (the original tab ${u3.tab}), with the note still chosen and marked`);
  await noteAct(p, 'redo'); await noteAct(p, 'redo'); await noteAct(p, 'redo');
  const r3 = await view(p);
  ok(r3.notes.startsWith('E7 ') && r3.tab.split(' ')[0] === '?' && !!r3.fit, 'Redo three times: back to E7, with the fit offered again');
  await p.click('#btnFit');
  await p.waitForTimeout(200);
  const fitted = await view(p);
  ok(fitted.mode === '-1' && fitted.notes.startsWith('E7 ') && fitted.tab === '24 0 3 0 2 2' && !fitted.fit && fitted.focus && !fitted.focus.dashed,
    `Fit after the correction: “1 octave lower” places the corrected E7 at fret 24 and keeps it E7 (${fitted.tab})`);
  ok(await timing(p) === times0 && await audioCrc(p) === crc0, 'Through all of this the recording is unchanged byte for byte and every note keeps its start and end');
  const txt = await exportTab(p, 'tab-fitted.txt');
  ok(!/\?/.test(txt) && /\(Guitar plays 1 octave lower than sung\.\)/.test(txt) && /e\|24/.test(txt), 'The exported text tab has every note placed, and says the guitar plays an octave lower');

  // 6. GPT's reproduction: E2 G#5 A5 A#5 B5 C6 fit exactly as sung; Automatic must keep all six
  await savedAs(p, [40, 80, 81, 82, 83, 84], 'auto');
  v = await view(p);
  ok(v.mode === 'auto' && v.options[0] === 'Automatic (as sung)' && v.tab === '0 16 17 18 19 20' && !v.fit && v.dots === 6,
    `E2 G#5 A5 A#5 B5 C6 on Automatic: six positions (${v.tab}); v0.6.4 chose two octaves lower and left E2 as ?`);
  ok(v.options.filter((o) => !o.startsWith('x ')).join(' | ') === 'Automatic (as sung) | As sung' && !/No single/.test(v.why) &&
    /“1 octave lower”: E2 would be below the open low E string\./.test(v.why) && /“1 octave higher”: G#5, A5, A#5, B5, C6 would be above the 24th fret\./.test(v.why),
    'Only “As sung” fits all six, so the other settings cannot be chosen, and beside the control it says which notes each would lose');

  // 7. a melody no one setting can fit: every note kept, the conflict named, nothing claimed
  await savedAs(p, [40, 96, 64, 62, 60, 62], 'auto');
  v = await view(p);
  ok(v.tab.split(' ').filter((x) => x === '?').length === 1 && v.cols === 6 && !v.fit &&
    /No single Guitar plays setting fits this whole melody: it runs from E2 to C7, the guitar reaches E2 to E6/.test(v.why) && /The melody spans 4 octaves and 8 semitones, more than the 4 octaves the guitar has\./.test(v.why),
    `E2 … C7 (wider than the guitar): Automatic places 5 of 6, the one ? stays, and the conflict is named (${v.tab})`);
  await savedAs(p, null, '-2');
  v = await view(p);
  ok(/places 5 of 6, the most any one setting can/.test(v.fit), `A saved setting that places fewer is offered the best fit, which says it is not complete: "${v.fit}"`);
  await p.click('#btnFit');
  await p.waitForTimeout(200);
  const partMsg = await p.textContent('#notice');
  v = await view(p);
  const txt2 = await exportTab(p, 'tab-conflict.txt');
  ok(/5 of 6 notes have a guitar position, the most any one setting allows\. The rest stay \?/.test(partMsg) && !/all 6/.test(partMsg) && v.tab.split(' ').filter((x) => x === '?').length === 1 &&
    /\? = not playable in standard tuning within 24 frets at this octave setting:/.test(txt2),
    'Fitting it places as many as possible and says plainly that one note still has no position; the exported tab explains that ?');
  await savedAs(p, [60, 62, 64, 104, 62, 60], 'auto');
  v = await view(p);
  ok(/it runs from C4 to G#7/.test(v.why) && /At “2 octaves lower”, the highest setting that places G#7, C4 would be C2, below E2; at “1 octave lower”, the lowest setting that places C4, G#7 would be G#6, above E6\./.test(v.why),
    `C4 … G#7 (within the guitar's span, but no one setting places both ends): the conflict between the two notes is spelled out`);
  // 8. (v0.7.0) another tuning and a capo: string names, positions and words follow the guitar
  await savedAs(p, [64, 62, 60, 62, 64, 64], 'auto');
  await p.selectOption('#gTuning', 'dadgad'); await p.selectOption('#gCapo', '2'); await p.waitForTimeout(200);
  await pick(p, 1);
  v = await view(p);
  const strings = await p.$$eval('#tab > text', (t) => t.slice(0, 6).map((x) => x.textContent).join(' '));
  const dNote = await p.textContent('#tabNote'), capoBar = await p.$('#fret rect.capo');
  ok(strings === 'd A G D A D' && v.tab === '0 3 3 3 0 0' && !!capoBar && /^DADGAD, capo 2 \(tab frets count from the capo\)\./.test(dNote) &&
    /D4: A string, fret 3 above the capo \(fret 5 on the neck\)\./.test(v.fretNote) && /^Fretboard in DADGAD, capo on fret 2/.test(v.board),
    `DADGAD with capo 2: strings d A G D A D, frets counted from the capo (${v.tab}), the capo drawn on the board: "${v.fretNote}"`);
  const why2 = v.why;
  ok(/would be below the low D string at the capo/.test(why2), 'Unavailable choices name the low D string at the capo, not a low E');
  const dTab = await exportTab(p, 'tab-dadgad.txt');
  ok(/\nDADGAD\nCapo 2: fret numbers count from the capo\.\n/.test(dTab) && /\nd\|0/.test(dTab) && /\nD\|-/.test(dTab), 'The exported text tab names the tuning and the capo, with the strings of that tuning');
  await reopen(p);
  v = await view(p);
  const kept2 = await p.evaluate(() => ({ g: JSON.stringify(SongCatcher.cur.idea.guitar), t: document.querySelector('#gTuning').value, c: document.querySelector('#gCapo').value }));
  ok(kept2.g === '{"tuning":"dadgad","capo":2}' && kept2.t === 'dadgad' && kept2.c === '2' && v.tab === '0 3 3 3 0 0', 'After closing and reopening, the idea keeps its tuning and capo');
  // a copy whose guitar setting is damaged is refused, not half restored
  const [cdl] = await Promise.all([p.waitForEvent('download'), p.click('#xCopy')]);
  const copyFile = path.join(OUT, 'idea-copy.json');
  await cdl.saveAs(copyFile);
  const copy = JSON.parse(fs.readFileSync(copyFile, 'utf8'));
  ok(copy.items[0].idea.guitar && copy.items[0].idea.guitar.tuning === 'dadgad', 'A Song Catcher copy carries the tuning and capo');
  copy.items[0].idea.guitar = { tuning: 'banjo', capo: 2 }; copy.items[0].idea.id = 'idea_damaged_guitar';
  const badFile = path.join(OUT, 'idea-copy-damaged.json');
  fs.writeFileSync(badFile, JSON.stringify(copy));
  await p.click('#nav [data-tab="capture"]');
  await p.waitForFunction(() => SCCore.view === 'home');
  await p.setInputFiles('#fileRestore', badFile);
  await p.waitForFunction(() => /guitar tuning or capo setting is damaged/.test(document.querySelector('#notice').textContent), null, { timeout: 10000 }).catch(() => {});
  ok(/guitar tuning or capo setting is damaged/.test(await p.textContent('#notice')) && !(await p.evaluate(async () => !!(await SCCore.store.get('ideas', 'idea_damaged_guitar')))),
    'A copy with an unknown tuning is refused and nothing from it is stored');
  copy.items[0].idea.guitar = { tuning: 'toString', capo: 2 }; copy.items[0].idea.id = 'idea_damaged_guitar2';
  fs.writeFileSync(badFile, JSON.stringify(copy));
  await p.evaluate(() => { document.querySelector('#notice').textContent = ''; });
  await p.setInputFiles('#fileRestore', badFile);
  await p.waitForFunction(() => /guitar tuning or capo setting is damaged/.test(document.querySelector('#notice').textContent), null, { timeout: 10000 }).catch(() => {});
  ok(/guitar tuning or capo setting is damaged/.test(await p.textContent('#notice')) && !(await p.evaluate(async () => !!(await SCCore.store.get('ideas', 'idea_damaged_guitar2')))),
    'A tuning named like a built-in word ("toString") is refused too');
  copy.items[0].idea.guitar = { tuning: 'dadgad', capo: 2 }; copy.items[0].idea.beat = { bpm: 'fast', beats: 4 }; copy.items[0].idea.id = 'idea_damaged_beat';
  fs.writeFileSync(badFile, JSON.stringify(copy));
  await p.evaluate(() => { document.querySelector('#notice').textContent = ''; });
  await p.setInputFiles('#fileRestore', badFile);
  await p.waitForFunction(() => /recording beat is damaged/.test(document.querySelector('#notice').textContent), null, { timeout: 10000 }).catch(() => {});
  ok(/recording beat is damaged/.test(await p.textContent('#notice')) && !(await p.evaluate(async () => !!(await SCCore.store.get('ideas', 'idea_damaged_beat')))), 'A copy whose recording beat is damaged is refused');
  await p.click('#ideaList li button'); await p.waitForSelector('#edit:not([hidden])');
  await p.selectOption('#gTuning', 'standard'); await p.selectOption('#gCapo', '0'); await p.waitForTimeout(200);
  v = await view(p);
  ok(v.tab === '0 3 1 3 0 0' && await p.evaluate(() => SongCatcher.cur.idea.guitar === undefined), 'Back to standard tuning with no capo: the original tab, and nothing extra stored with the idea');
  // 9. (v0.9.2) a fingering preference, and the other places the chosen note can be played
  const notesBefore = await p.evaluate(() => JSON.stringify(SongCatcher.cur.idea.notes));
  await p.selectOption('#gFinger', 'closed'); await p.waitForTimeout(200);
  v = await view(p);
  ok(v.tab === '5 3 1 3 5 5' && /no open strings/.test(await p.textContent('#tabNote')), `No open strings: ${v.tab} (all on the B string; the easiest was 0 3 1 3 0 0)`);
  await p.selectOption('#gFinger', 'position'); await p.waitForTimeout(200);
  v = await view(p);
  ok(v.tab === '5 3 5 3 5 5' && /keep your hand in one position \(frets 3–5\)/.test(await p.textContent('#tabNote')), `Stay in one place: ${v.tab}, within frets 3 to 5`);
  ok(await p.evaluate((b) => JSON.stringify(SongCatcher.cur.idea.notes) === b && SongCatcher.cur.idea.fingering === 'position', notesBefore), 'The notes are unchanged; the preference is kept with the idea');
  await pick(p, 0);
  v = await view(p);
  const rings = await p.$$eval('#fretFocus circle.alt', (c) => c.length);
  ok(rings === 5 && /E4: B string, fret 5\. Also playable on the G string, fret 9; high E string, open; D string, fret 14; A string, fret 19; low E string, fret 24 \(the dashed rings\)\./.test(v.fretNote),
    `The chosen note's other places show as ${rings} dashed rings on the fretboard and are named: "${v.fretNote}"`);
  await reopen(p);
  v = await view(p);
  ok(v.tab === '5 3 5 3 5 5' && await p.$eval('#gFinger', (x) => x.value) === 'position', 'After closing and reopening, the idea keeps its fingering');
  await p.selectOption('#gFinger', 'easy'); await p.waitForTimeout(200);
  v = await view(p);
  ok(v.tab === '0 3 1 3 0 0' && await p.evaluate(() => SongCatcher.cur.idea.fingering === undefined), 'Back to Easiest: the original tab, and nothing extra stored with the idea');
  copy.items[0].idea.beat = { bpm: 96, beats: 4 }; copy.items[0].idea.fingering = 'thumb'; copy.items[0].idea.id = 'idea_damaged_fingering';
  fs.writeFileSync(badFile, JSON.stringify(copy));
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
  await p.evaluate(() => { document.querySelector('#notice').textContent = ''; });
  await p.setInputFiles('#fileRestore', badFile);
  await p.waitForFunction(() => /fingering preference is damaged/.test(document.querySelector('#notice').textContent), null, { timeout: 10000 }).catch(() => {});
  ok(/fingering preference is damaged/.test(await p.textContent('#notice')) && !(await p.evaluate(async () => !!(await SCCore.store.get('ideas', 'idea_damaged_fingering')))), 'A copy whose fingering preference is damaged is refused');
  await p.screenshot({ path: path.join(OUT, 'guitar-tab.png'), fullPage: true });
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
