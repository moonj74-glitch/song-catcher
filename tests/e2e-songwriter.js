// Song Catcher, SONG WRITERv1 (issue #4): the songwriting summary under the notes, four mood arrangements of the
// same melody with one-tap audition, tempo choices (measured, half-time, double-time, tap), and saving only on an
// explicit "Add to the song". The recording, notes and stored pieces never change. iPhone-sized screen
// in Chromium with a fake microphone (not Safari). Runs its own server on port 8786.
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs');
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8786, URL = `http://localhost:${PORT}/`;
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

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 390, height: 844 } });
  const p = await context.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(URL);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#btnRecord'); await p.waitForTimeout(9300); await p.click('#btnStop'); await ready(p);
  // a melody with room for different harmony: "Mary had a little lamb", as corrected notes, replacing what was found
  const MARYN = [64, 62, 60, 62, 64, 64, 64, 64, 62, 62, 62, 62, 64, 67, 67, 67, 64, 62, 60, 62, 64, 64, 64, 64, 62, 62, 64, 62, 60, 60, 60, 60];
  await p.evaluate((ms) => {
    const i = SongCatcher.cur.idea, d = Math.max(0.1, (i.duration - 0.2) / ms.length);
    i.notes = ms.map((m, k) => ({ id: 'mn' + k, midi: m, start: +(0.1 + k * d).toFixed(3), end: +(0.1 + k * d + d * 0.9).toFixed(3), span: [+(0.1 + k * d).toFixed(3), +(0.1 + k * d + d * 0.9).toFixed(3)], edited: true }));
    document.querySelector('#zoom').dispatchEvent(new Event('input'));
  }, MARYN);
  await p.waitForTimeout(300);
  await p.selectOption('#chPer', 'half'); await p.waitForTimeout(200); // two chords a bar, as a songwriter might for this tune
  const before = await p.evaluate(async () => { const i = SongCatcher.cur.idea, a = await SCCore.store.get('audio', i.id); return { notes: JSON.stringify(i.notes), crc: SC.crc32(new Uint8Array(a.buf)), audioCrc: i.audioCrc }; });

  // 1. the summary under the notes
  const sum = await p.evaluate(() => ({ shown: !document.querySelector('#swSummary').hidden, tempo: document.querySelector('#swTempo').textContent, key: document.querySelector('#swKey').textContent, prog: document.querySelector('#swProg').textContent,
    above: document.querySelector('#swSummary').getBoundingClientRect().top < document.querySelector('#chordCard').getBoundingClientRect().top }));
  ok(sum.shown && /BPM|Free time/.test(sum.tempo) && /major|minor/.test(sum.key) && sum.prog.split(' ').length >= 4 && sum.above,
    `A songwriting summary sits under the notes: ${sum.tempo} · ${sum.key} · ${sum.prog}`);
  await p.click('#swSummary'); await p.waitForTimeout(600);
  ok(await p.evaluate(() => { const r = document.querySelector('#chordCard').getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }), 'Tapping it brings the chords and moods into view');

  // 2. four moods: each gives its own chords for this melody (with the key and tempo kept), and the summary follows
  const progs = {};
  for (const m of ['warm', 'melancholy', 'dark', 'americana']) {
    await p.click(`#swMoods .sw-mood[data-mood="${m}"]`); await p.waitForTimeout(250);
    progs[m] = await p.evaluate(() => ({ strip: [...document.querySelectorAll('#chStrip .chip b')].map((b) => b.textContent).join(' '), on: document.querySelector('#swMoods .sw-mood.on').dataset.mood,
      summary: document.querySelector('#swProg').textContent, playing: SongCatcher.cur && document.querySelector('#swMoods .sw-mood.playing') ? document.querySelector('#swMoods .sw-mood.playing').dataset.mood : '' }));
  }
  const distinct = new Set(Object.values(progs).map((x) => x.strip)).size;
  ok(distinct >= 3 && Object.entries(progs).every(([m, x]) => x.on === m && x.summary.startsWith(x.strip.split(' ').slice(0, 12).join(' '))),
    `The four moods give ${distinct} different progressions for the same melody, and the summary follows: ${Object.entries(progs).map(([m, x]) => m + ': ' + x.strip).join(' | ')}`);
  ok(Object.entries(progs).every(([m, x]) => x.playing === m), 'Each mood tap plays that mood at once (one-tap audition), the one playing marked');
  ok(/Bb/.test(progs.dark.strip) || /Fm|Ab/.test(progs.dark.strip), `Dark borrows from the minor key where the melody allows (${progs.dark.strip})`);
  const playState = await p.evaluate(() => ({ oscs: document.querySelectorAll('#swMoods .sw-mood.playing').length }));
  ok(playState.oscs === 1, 'Only one mood is playing at a time: switching moods stops the previous preview');
  // the same mood tapped again stops it
  await p.click('#swMoods .sw-mood[data-mood="americana"]'); await p.waitForTimeout(200);
  ok(await p.evaluate(() => !document.querySelector('#swMoods .sw-mood.playing') && !document.querySelector('#chStrip .chip.now')), 'Tapping the mood that is playing stops it');
  // with your recording: the audio element plays, and stops cleanly when another mood is chosen
  await p.selectOption('#swHear', 'orig');
  await p.click('#swMoods .sw-mood[data-mood="melancholy"]'); await p.waitForTimeout(500);
  const recPlaying = await p.evaluate(() => SongCatcher.cur.audioEl && !SongCatcher.cur.audioEl.paused);
  await p.click('#swMoods .sw-mood[data-mood="warm"]'); await p.waitForTimeout(300);
  const switched = await p.evaluate(() => ({ playing: document.querySelector('#swMoods .sw-mood.playing') && document.querySelector('#swMoods .sw-mood.playing').dataset.mood, audio: SongCatcher.cur.audioEl && !SongCatcher.cur.audioEl.paused }));
  await p.click('#swMoods .sw-mood[data-mood="warm"]'); await p.waitForTimeout(200);
  const stopped = await p.evaluate(() => SongCatcher.cur.audioEl.paused);
  ok(recPlaying && switched.playing === 'warm' && switched.audio && stopped, 'Moods play with your own recording too; switching restarts with the new chords, and a second tap stops the recording');
  ok(await p.evaluate((b) => { const i = SongCatcher.cur.idea; return JSON.stringify(i.notes) === b; }, before.notes), 'Choosing and hearing moods never changes the notes');

  // 3. tempo choices: measured, half-time, double-time; tap tempo; the notes keep their times
  const t0 = await p.evaluate(() => ({ words: document.querySelector('#swTempoWords').textContent, chips: [...document.querySelectorAll('#swTempoChips button')].map((b) => b.textContent), bars: document.querySelectorAll('#chStrip .chip').length }));
  const half = t0.chips.find((c) => /^Half-time/.test(c)), dbl = t0.chips.find((c) => /^Double-time/.test(c));
  ok(/BPM/.test(t0.words) && /^Measured \d+/.test(t0.chips[0]) && (half || dbl), `Tempo is explained in words ("${t0.words}") with choices: ${t0.chips.join(', ')}`);
  if (dbl) {
    await p.click(`#swTempoChips button:has-text("${dbl}")`); await p.waitForTimeout(200);
    const t1 = await p.evaluate(() => ({ bpm: document.querySelector('#chBpm').value, bars: document.querySelectorAll('#chStrip .chip').length, on: document.querySelector('#swTempoChips button.on').textContent, sum: document.querySelector('#swTempo').textContent }));
    ok(t1.bpm === dbl.split(' ')[1] && t1.bars > t0.bars && /^Double-time/.test(t1.on) && /your choice/.test(t1.sum), `Double-time (${t1.bpm} BPM) gives shorter bars (${t0.bars} → ${t1.bars} chords) and the summary says it is your choice`);
  }
  await p.click('#swTempoChips button >> nth=0'); await p.waitForTimeout(150);
  // Schedule clicks inside the browser so Playwright's actionability and protocol
  // delays cannot accumulate on top of each intended half-second interval.
  const tap = await p.evaluate(async () => {
    const button = document.querySelector('#swTap');
    const start = performance.now();
    const times = [];
    for (let k = 0; k < 5; k++) {
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, start + k * 500 - performance.now())));
      times.push(performance.now());
      button.click();
    }
    const gaps = times.slice(1).map((time, k) => time - times[k]);
    const sorted = [...gaps].sort((a, b) => a - b);
    return {
      bpm: +document.querySelector('#chBpm').value,
      label: button.textContent,
      expected: Math.round(60000 / sorted[sorted.length >> 1]),
      gaps: gaps.map(Math.round)
    };
  });
  ok(Math.abs(tap.expected - 120) <= 12 && Math.abs(tap.bpm - tap.expected) <= 1 &&
    tap.label === 'Tap tempo: ' + tap.bpm,
    `Tap tempo: measured gaps ${tap.gaps.join('/')} ms, expected ${tap.expected} BPM, displayed ${tap.bpm} BPM`);
  ok(await p.evaluate((b) => JSON.stringify(SongCatcher.cur.idea.notes) === b, before.notes), 'Changing the tempo changes only the bars and chords, never the notes or their times');

  // a chord list chosen in "Choose from" is the Standard arrangement: choosing one leaves the mood
  await p.click('#swMoods .sw-mood[data-mood="dark"]'); await p.waitForTimeout(150); await p.click('#chStop');
  await p.selectOption('#chStyle', 'folk'); await p.waitForTimeout(200);
  const st = await p.evaluate(() => ({ on: document.querySelector('#swMoods .sw-mood.on').dataset.mood, label: document.querySelector('#swProgLabel').textContent }));
  await p.selectOption('#chStyle', 'simple'); await p.waitForTimeout(150);
  ok(st.on === '' && st.label === 'Chords', 'Choosing a chord list under "Choose from" goes back to Standard (a mood has its own chords)');
  // 4. explicit save only: trying moods keeps nothing; only "Add to the song" adds the arrangement shown
  await p.click('#swMoods .sw-mood[data-mood="melancholy"]'); await p.waitForTimeout(150);
  await p.click('#swMoods .sw-mood[data-mood="melancholy"]'); // (stop the preview)
  await p.click('#ideaSong button:has-text("Make it a song")'); await p.waitForFunction(() => SCCore.view === 'write');
  const songId = await p.evaluate(() => SCCore.lib.current.id);
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
  await p.click('#ideaList li button'); await ready(p);
  for (const m of ['dark', 'americana', 'warm', 'melancholy']) { await p.click(`#swMoods .sw-mood[data-mood="${m}"]`); await p.waitForTimeout(120); }
  await p.click('#swMoods .sw-mood[data-mood="melancholy"]'); await p.waitForTimeout(800);
  const kept = await p.evaluate(async (id) => { const s = await SCCore.store.get('songs', id), i = await SCCore.store.get('ideas', SongCatcher.cur.idea.id); return { spare: s.spare || '', idea: JSON.stringify(i).includes('melancholy') }; }, songId);
  ok(kept.spare === '' && !kept.idea, 'Trying moods keeps nothing: not in the song, not with the idea');
  const shownProg = await p.evaluate(() => [...document.querySelectorAll('#chStrip .chip b')].map((b) => b.textContent).join(' '));
  await p.click('#chToSong'); await p.waitForTimeout(600);
  const song = await p.evaluate(async (id) => { const s = await SCCore.store.get('songs', id); return { spare: s.spare || '', draft: s.draft || '' }; }, songId);
  ok(/Nothing in its lyrics was changed/.test(await p.textContent('#notice')), 'Adding says where the chords went and that the lyrics were not changed');
  ok(/mood: Melancholy \/ intimate/.test(song.spare) && song.spare.includes(shownProg.split(' ')[1]) && song.draft === '', `Added, the melancholy chords go into the song's spare lines (never its lyrics): "${song.spare.split('\n')[1] || ''}"`);

  // 5. the recording and the notes are exactly as before; no stray pieces; phone layout
  const after = await p.evaluate(async () => { const i = SongCatcher.cur.idea, a = await SCCore.store.get('audio', i.id); return { notes: JSON.stringify(i.notes), crc: SC.crc32(new Uint8Array(a.buf)), audioCrc: i.audioCrc, sessions: (await SCCore.store.all('sessions')).length, chunks: (await SCCore.store.keys('chunks')).length }; });
  ok(after.notes === before.notes && after.crc === before.crc && after.audioCrc === before.audioCrc && after.sessions === 0 && after.chunks === 0, 'The recording is byte for byte the same, the notes unchanged, and no recording pieces are left behind');
  const wide = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  const targets = await p.evaluate(() => [...document.querySelectorAll('#swMoods .sw-mood')].every((b) => b.getBoundingClientRect().height >= 44));
  ok(wide && targets, 'On a phone-sized screen nothing scrolls sideways, and the mood buttons are thumb-sized (44 px or more)');
  await p.screenshot({ path: path.join(process.env.SHOTS || require('os').tmpdir(), 'songwriter.png'), fullPage: false });
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
