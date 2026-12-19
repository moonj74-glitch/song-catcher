// Song Catcher (SONG WRITERv6 INTEGRATE): the songwriting features (PR #5) and the vocal-runs repair (PR #6) together,
// on an iPhone-sized screen in Chromium with a fake microphone (not Safari): the option beside the mood and tempo
// controls, Detect again keeping hand corrections, chord previews never touching the recording, saving only through
// "Add to the song", consecutive takes, recovery after an interrupted take, and a full backup restored into an empty
// library. Runs its own server on port 8788.
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs');
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8788, URL = `http://localhost:${PORT}/`;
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

const OUT = require('os').tmpdir();
const home = (p) => p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
const openApp = async (browser, errors) => {
  const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 390, height: 844 } });
  const p = await context.newPage(); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(URL); await home(p); return { context, p };
};
const openTitled = async (p, title) => {
  // (Capture is tapped only when another screen is showing: tapped on the home screen, its switch can finish after
  //  the idea below has opened, which a person cannot tap fast enough to do)
  if (await p.evaluate(() => SCCore.view !== 'home')) { await p.click('#nav [data-tab="capture"]'); await home(p); }
  await p.waitForTimeout(400);
  await p.waitForFunction((t) => [...document.querySelectorAll('#ideaList li button')].some((b) => (b.querySelector('.t') || b).textContent.includes(t)), title);
  await p.evaluate((t) => [...document.querySelectorAll('#ideaList li button')].find((b) => (b.querySelector('.t') || b).textContent.includes(t)).click(), title);
  await p.waitForFunction((t) => !document.querySelector('#edit').hidden && SongCatcher.cur && SongCatcher.cur.idea.title === t, title, { timeout: 15000 }); // (the previous idea may still count as ready)
  await ready(p); await p.waitForTimeout(300);
};
const title = async (p, t) => { await p.fill('#title', t); await p.press('#title', 'Tab'); await p.waitForTimeout(600); };
// what is stored for the open idea: its record, its recording's check, and the recovery store
const stored = (p) => p.evaluate(async () => {
  const i = SongCatcher.cur.idea, s = await SCCore.store.get('ideas', i.id), a = await SCCore.store.get('audio', i.id);
  return { id: i.id, keys: Object.keys(s).sort().join(','), orn: s.ornaments, notes: JSON.stringify(s.notes.map((n) => [n.start, n.end, n.midi, !!n.edited])), crc: SC.crc32(new Uint8Array(a.buf)), audioCrc: s.audioCrc, sha: s.audioSha256, key: SongCatcher.contentKey(s),
    sessions: (await SCCore.store.all('sessions')).length, chunks: (await SCCore.store.keys('chunks')).length };
});
const view = (p) => p.evaluate(() => ({ mood: (document.querySelector('#swMoods .sw-mood.on') || {}).dataset?.mood, playing: !!document.querySelector('#swMoods .sw-mood.playing'), bpm: document.querySelector('#chBpm').value,
  orn: document.querySelector('#ornaments').checked, summary: !document.querySelector('#swSummary').hidden, tempo: document.querySelector('#swTempo').textContent, prog: document.querySelector('#swProgLabel').textContent }));

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  let { context, p } = await openApp(browser, errors);

  // 1. take one, with a hand correction, the vocal-runs option, a mood and a tempo choice
  await p.click('#btnRecord'); await p.waitForTimeout(4200); await p.click('#btnStop'); await ready(p); await p.waitForTimeout(400);
  await title(p, 'Take one');
  await p.evaluate(() => document.querySelector('#roll').scrollIntoView({ block: 'center' })); await p.waitForTimeout(200);
  const nb = await p.evaluate(() => SongCatcher.noteBox(1));
  await p.mouse.click((nb.x0 + nb.x1) / 2, nb.y); await p.waitForTimeout(150);
  await p.evaluate(() => SongCatcher.act('up')); await p.waitForTimeout(700);
  const s0 = await stored(p), corrected = JSON.parse(s0.notes).filter((n) => n[3]);
  await p.check('#ornaments'); await p.waitForTimeout(700);
  await p.click('#swMoods .sw-mood[data-mood="dark"]'); await p.waitForTimeout(200); await p.click('#chStop');
  const chip = await p.evaluate(() => { const b = [...document.querySelectorAll('#swTempoChips button')].find((x) => /^(Double|Half)-time/.test(x.textContent)); if (b) b.click(); return b ? b.textContent : ''; });
  await p.waitForTimeout(300);
  const v1 = await view(p);
  ok(corrected.length === 1 && v1.orn && v1.mood === 'dark' && v1.bpm === chip.split(' ')[1] && v1.summary && /Dark/.test(v1.prog),
    `The vocal-runs option, a mood (Dark) and a tempo choice (${chip}) sit side by side on one idea with a hand correction`);

  // 2. Detect again while a mood preview plays: the correction is kept exactly, the choices stay, the preview stops
  await p.click('#swMoods .sw-mood[data-mood="dark"]'); await p.waitForTimeout(250);
  const wasPlaying = (await view(p)).playing;
  await p.click('#btnReanalyze'); await p.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 20000 }); await p.waitForTimeout(700);
  const s1 = await stored(p), v2 = await view(p), after = JSON.parse(s1.notes);
  ok(wasPlaying && corrected.every((c) => after.some((n) => JSON.stringify(n) === JSON.stringify(c))), `Detect again with the option on, during a mood preview, keeps the hand correction exactly (${after.length} notes)`);
  ok(v2.orn && v2.mood === 'dark' && v2.bpm === v1.bpm && v2.summary && !v2.playing && !(await p.evaluate(() => SongCatcher.cur && document.querySelector('#chStrip .chip.now'))),
    'After Detect again the option, the mood and the tempo choice are still chosen, the summary is shown, and nothing is left playing');

  // 3. chord previews (all four moods, with the recording and with the notes) never touch the recording or the idea
  await p.selectOption('#swHear', 'orig');
  for (const m of ['warm', 'melancholy', 'dark', 'americana']) { await p.click(`#swMoods .sw-mood[data-mood="${m}"]`); await p.waitForTimeout(250); }
  await p.click('#chStop'); await p.selectOption('#swHear', 'notes');
  for (const m of ['americana', '']) { await p.click(`#swMoods .sw-mood[data-mood="${m}"]`); await p.waitForTimeout(200); }
  await p.click('#chStop'); await p.click('#swMoods .sw-mood[data-mood="melancholy"]'); await p.click('#chStop'); await p.waitForTimeout(700);
  const s2 = await stored(p);
  ok(s2.crc === s0.crc && s2.audioCrc === s0.audioCrc && s2.sha === s0.sha && s2.notes === s1.notes && s2.key === s1.key && s2.keys === s1.keys && !/mood|bpm|tempo/i.test(s2.keys),
    'Chord previews with the recording and with the notes leave the recording byte for byte, the notes and the fingerprint unchanged, and store no mood or tempo with the idea');

  // 4. saving: only "Add to the song", into the spare lines; the option stays with the idea
  await p.click('#ideaSong button:has-text("Make it a song")'); await p.waitForFunction(() => SCCore.view === 'write');
  const songId = await p.evaluate(() => SCCore.lib.current.id);
  await p.fill('#wDraft', '[C]Words that stay as typed'); await p.waitForTimeout(700);
  await openTitled(p, 'Take one');
  const v3 = await view(p);
  const spare0 = await p.evaluate(async (id) => (await SCCore.store.get('songs', id)).spare || '', songId);
  await p.click('#chToSong'); await p.waitForTimeout(700);
  const song = await p.evaluate(async (id) => { const s = await SCCore.store.get('songs', id); return { spare: s.spare || '', draft: s.draft }; }, songId), s3 = await stored(p);
  ok(spare0 === '' && v3.orn && /mood: Melancholy/.test(song.spare) && song.draft === '[C]Words that stay as typed' && s3.orn === true && s3.crc === s0.crc && s3.notes === s1.notes,
    'Reopened, the idea keeps its option (the mood preview is Standard again); only "Add to the song" saves, into the spare lines, with the mood named; lyrics, notes and recording untouched');

  // 5. a second take straight after, in the same session: its own settings, nothing carried over
  await p.click('#nav [data-tab="capture"]'); await home(p);
  await p.click('#btnRecord'); await p.waitForTimeout(3000); await p.click('#btnStop'); await ready(p); await p.waitForTimeout(400);
  await title(p, 'Take two');
  const t2 = await stored(p), v4 = await view(p);
  ok(t2.id !== s0.id && t2.orn === undefined && !v4.orn && v4.mood === '' && t2.sessions === 0 && t2.chunks === 0 && t2.crc === t2.audioCrc,
    'A consecutive take gets its own recording, verified, with the option off and the Standard chords, and no recording pieces are left behind');

  // 6. recovery: a take interrupted by a reload is recovered whole, and the new controls work on it
  await p.click('#nav [data-tab="capture"]'); await home(p);
  await p.click('#btnRecord'); await p.waitForFunction(() => SongCatcher.rec.active, null, { timeout: 10000 }); await p.waitForTimeout(2600);
  await p.reload(); await home(p);
  await p.waitForSelector('#recovery:not([hidden])', { timeout: 10000 });
  await p.click('#recovery button.primary'); await ready(p); await p.waitForTimeout(500);
  await title(p, 'Take three');
  const t3 = await stored(p);
  await p.click('#swMoods .sw-mood[data-mood="warm"]'); await p.waitForTimeout(250);
  const v5 = await view(p); await p.click('#chStop');
  ok(t3.crc === t3.audioCrc && t3.sessions === 0 && t3.chunks === 0 && t3.orn === undefined && !v5.orn && (v5.playing || !v5.summary),
    `An interrupted take is recovered after a reload, verified, with its pieces cleared; the moods ${v5.summary ? 'play on it' : 'wait for enough notes'}`);
  const lib = await p.evaluate(async () => (await SCCore.store.all('ideas')).map((i) => ({ title: i.title, orn: i.ornaments, notes: JSON.stringify(i.notes.map((n) => [n.start, n.end, n.midi, !!n.edited])), crc: i.audioCrc })).sort((a, b) => a.title.localeCompare(b.title)));

  // 7. backup of everything, restored into a separate empty library: same recordings, notes, option and song
  await p.click('#nav [data-tab="capture"]'); await home(p);
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.click('#btnBackup')]);
  const bk = path.join(OUT, 'sc-integration-backup.json'); await dl.saveAs(bk);
  const fresh = await openApp(browser, errors);
  await fresh.p.setInputFiles('#fileRestore', bk);
  await fresh.p.waitForFunction(() => /Restore finished|restored/i.test(document.querySelector('#notice').textContent), null, { timeout: 30000 }); await fresh.p.waitForTimeout(600);
  const lib2 = await fresh.p.evaluate(async () => {
    const out = [];
    for (const i of await SCCore.store.all('ideas')) { const a = await SCCore.store.get('audio', i.id); out.push({ title: i.title, orn: i.ornaments, notes: JSON.stringify(i.notes.map((n) => [n.start, n.end, n.midi, !!n.edited])), crc: i.audioCrc, ok: SC.crc32(new Uint8Array(a.buf)) === i.audioCrc }); }
    const songs = await SCCore.store.all('songs');
    return { ideas: out.sort((a, b) => a.title.localeCompare(b.title)), spare: songs.map((s) => s.spare || '').join('|') };
  });
  ok(lib.length === 3 && JSON.stringify(lib2.ideas.map(({ ok: _, ...r }) => r)) === JSON.stringify(lib) && lib2.ideas.every((i) => i.ok) && /mood: Melancholy/.test(lib2.spare) && lib2.ideas.filter((i) => i.orn === true).length === 1,
    'A backup restored into an empty library brings back all three takes byte for byte with their notes and corrections, the option only on take one, and the song with its mood chords');
  await fresh.context.close();

  // 7b. a preview of the notes, or of chords, stops when the notes change (an edit, Undo); your own recording playing
  //     alone keeps playing while you correct
  {
    await openTitled(p, 'Take one');
    await p.evaluate(() => { const n = SongCatcher.cur.idea.notes.find((x) => !x.edited) || SongCatcher.cur.idea.notes[0]; SongCatcher.cur.sel = n.id; });
    const playingAfter = async (start, action) => { await p.evaluate(start); await p.waitForTimeout(250); const before = await p.evaluate(() => SongCatcher.playing); await p.evaluate(action); await p.waitForTimeout(150); const after = await p.evaluate(() => SongCatcher.playing); await p.evaluate(() => SongCatcher.stopPlayback()); return [before, after]; };
    const a = await playingAfter(() => SongCatcher.startPlayback('notes'), () => SongCatcher.act('up'));
    const b2 = await playingAfter(() => SongCatcher.startPlayback('orig'), () => SongCatcher.act('down'));
    const c = await playingAfter(() => document.querySelector('#swMoods .sw-mood[data-mood="warm"]').click(), () => SongCatcher.act('undo'));
    const d = await playingAfter(() => document.querySelector('#chPlayRec').click(), () => SongCatcher.act('redo'));
    ok(a[0] === 'notes' && a[1] === '' && b2[0] === 'orig' && b2[1] === 'orig' && /chords/.test(c[0]) && c[1] === '' && d[0] === 'orig+chords' && d[1] === '',
      `A preview of the notes or of chords stops when the notes change (edit ${a.join('→') || '-'}, Undo ${c.join('→') || '-'}, Redo ${d.join('→') || '-'}); your recording alone keeps playing through an edit (${b2.join('→')})`);
  }

  // 8. iPhone-sized layout with both features on screen
  await openTitled(p, 'Take one');
  const lay = await p.evaluate(() => ({ wide: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    moods: [...document.querySelectorAll('#swMoods .sw-mood')].every((b) => b.getBoundingClientRect().height >= 44),
    box: document.querySelector('#ornaments').getBoundingClientRect().width >= 20, sum: !document.querySelector('#swSummary').hidden && document.querySelector('#swSummary').getBoundingClientRect().width <= innerWidth }));
  ok(lay.wide && lay.moods && lay.box && lay.sum, 'On a 390 px screen the summary, mood buttons, tempo choices and the vocal-runs option all fit, with thumb-sized targets and no sideways scroll');
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close(); server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
