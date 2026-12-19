// Song Catcher v0.7.0: "Chords that could go with it" on the Capture screen. A melody's key and tempo
// are guessed, a chord is suggested for each bar (and shown over the tab), tapping a chord tries the
// next suggestion, the melody or the recording plays with the chords, and the chords can be copied
// or added to a song's spare lines without touching its lyrics or the recording. Phone-sized
// screen. Runs its own server on port 8778. (Chromium with a fake microphone, not Safari.)
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-chords');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8778, URL = `http://localhost:${PORT}/`;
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
// "Mary had a little lamb" at 100 beats per minute (fictional test material; the tune is traditional)
const TUNE = [[64, 1], [62, 1], [60, 1], [62, 1], [64, 1], [64, 1], [64, 2], [62, 1], [62, 1], [62, 2], [64, 1], [67, 1], [67, 2], [64, 1], [62, 1], [60, 1], [62, 1], [64, 1], [64, 1], [64, 1], [64, 1], [62, 1], [62, 1], [64, 1], [62, 1], [60, 4]];
const chips = (p) => p.$$eval('#chStrip .chip', (a) => a.map((x) => x.querySelector('b').textContent + (x.classList.contains('picked') ? '*' : '')).join(' '));
const tabChords = (p) => p.$$eval('#tab .tab-chord', (a) => a.map((x) => x.textContent).join(' '));
const savedNow = (p) => p.waitForFunction(() => /Saved on this device/.test(document.querySelector('#saveState').textContent), null, { timeout: 5000 });

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({ permissions: ['microphone', 'clipboard-read', 'clipboard-write'], viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const p = await context.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(URL);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#btnRecord');
  await p.waitForTimeout(2500);
  await p.click('#btnStop');
  await p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 20000 });
  // the notes of the whole tune, as if sung and corrected (the recording itself stays as recorded)
  await savedNow(p);
  const crc0 = await p.evaluate(async () => { const a = await SCCore.store.get('audio', SongCatcher.cur.idea.id); return SC.crc32(new Uint8Array(a.buf)); });
  await p.evaluate(async (tune) => {
    const i = SongCatcher.cur.idea, q = 0.6; let t = 0.3;
    i.notes = tune.map(([m, b], k) => { const n = { id: 'n' + k, start: +t.toFixed(3), end: +(t + b * q * 0.9).toFixed(3), midi: m, edited: true, span: [+t.toFixed(3), +(t + b * q * 0.9).toFixed(3)] }; t += b * q; return n; });
    i.duration = Math.max(i.duration, t + 0.5);
    await SCCore.store.put('ideas', i);
  }, TUNE);
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#ideaList li button');
  await p.waitForSelector('#edit:not([hidden])');
  await p.waitForTimeout(300);
  const notes0 = await p.evaluate(() => JSON.stringify(SongCatcher.cur.idea.notes));

  // 1. the suggestion
  const info = await p.textContent('#chInfo'), first = await chips(p);
  ok(/^Key C major \(a guess: several keys fit about equally; chosen because the melody ends on C\)\. About 100 beats per minute, bars of 4 beats from the first note\./.test(info),
    `Key and tempo are guessed and said to be guesses: "${info.split('. Tap')[0]}."`);
  ok(first.split(' ').length === 8 && first.startsWith('C ') && first.endsWith(' C') && first.split(' ').every((c) => ['C', 'F', 'G', 'Am'].includes(c)),
    `One chord for each of the 8 bars, from C F G Am, starting and ending on C (${first})`);
  ok(await tabChords(p) === first, 'The same chords are shown over the tab, each over the first note of its bar');
  ok(await p.$eval('#chKey option', (o) => o.textContent) === 'Automatic (C, a guess)', 'The key menu says which key Automatic chose');
  // the note grid shows the bars and their chords (a canvas: compared with and without them)
  const gridWith = await p.evaluate(() => document.querySelector('#roll').toDataURL());
  await p.uncheck('#showBars'); await p.waitForTimeout(150);
  const gridWithout = await p.evaluate(() => document.querySelector('#roll').toDataURL());
  await p.check('#showBars'); await p.waitForTimeout(150);
  const gridAgain = await p.evaluate(() => document.querySelector('#roll').toDataURL());
  ok(gridWith !== gridWithout && gridAgain !== gridWithout, 'The note grid draws the bars and their chords, and "Show bars and chords" turns them off and on');

  // 2. tapping a chord tries the next suggestion; the tab follows; back to the suggestion
  const alts = await p.evaluate(() => document.querySelector('#chStrip .chip[data-seg="1"]').title);
  await p.click('#chStrip .chip[data-seg="1"]');
  const tapped = await chips(p);
  ok(tapped.split(' ')[1].endsWith('*') && tapped.split(' ')[1] !== first.split(' ')[1] + '*' && (await tabChords(p)).split(' ')[1] === tapped.split(' ')[1].replace('*', ''),
    `Tapping bar 2 tries the next suggestion (${tapped.split(' ')[1].replace('*', '')}, marked as chosen by you); the tab shows it too. (${alts})`);
  for (let i = 0; i < 3; i++) await p.click('#chStrip .chip[data-seg="1"]');
  ok(await chips(p) === first, 'Tapping through all the choices comes back to the suggestion');

  // 3. the choices change the suggestion
  await p.selectOption('#chKey', 'G');
  const g = await chips(p);
  ok(g.split(' ').every((c) => ['G', 'C', 'D', 'Em'].includes(c)) && /^Key G major\. /.test(await p.textContent('#chInfo')), `In G major: ${g}`);
  await p.selectOption('#chKey', 'auto');
  await p.selectOption('#chPer', 'half');
  ok((await chips(p)).split(' ').length === 16 && (await p.$eval('#chStrip .chip[data-seg="3"] small', (x) => x.textContent)).startsWith('bar 2½'), 'Two chords a bar: 16 chips, labelled bar 1, 1½, 2, 2½ …');
  await p.selectOption('#chPer', 'bar');
  await p.fill('#chBpm', '50'); await p.press('#chBpm', 'Tab');
  ok((await chips(p)).split(' ').length === 4 && /About 50 beats per minute, bars/.test(await p.textContent('#chInfo')), 'A tempo typed in replaces the guess: half as fast, 4 bars');
  await p.fill('#chBpm', ''); await p.press('#chBpm', 'Tab');
  ok(await chips(p) === first, 'Clearing the tempo goes back to the guess');

  // 3b. a chord chosen by tapping belongs to the notes as they were: changing a note clears the choices
  await p.click('#chStrip .chip[data-seg="1"]');
  ok((await chips(p)).includes('*'), 'A tapped choice is marked');
  await p.click('#tab rect[data-i="5"]');
  await p.click('[data-act="up"]');
  await p.waitForTimeout(300);
  ok(!(await chips(p)).includes('*'), 'After a note is corrected the bars are worked out again, so earlier choices are cleared rather than landing on the wrong bar');
  await p.click('[data-act="undo"]');
  await p.waitForTimeout(300);
  ok(await chips(p) === first, 'Undo brings back the same suggestion');
  await p.evaluate(() => { SongCatcher.cur.idea.view.cursor = 0; }); // (choosing the note moved the play position)

  // 4. hearing it: the chord playing is lit, and Stop lets go
  await p.click('#chPlayNotes');
  await p.waitForFunction(() => document.querySelector('#chStrip .chip.now'), null, { timeout: 4000 }).catch(() => {});
  const lit = await p.$$eval('#chStrip .chip.now', (a) => a.length);
  await p.click('#chStop');
  await p.waitForTimeout(150);
  ok(lit === 1 && await p.$$eval('#chStrip .chip.now', (a) => a.length) === 0, 'Notes + chords plays with the current chord lit; Stop ends it');
  await p.click('#chPlayRec');
  await p.waitForTimeout(900);
  const recPlaying = await p.evaluate(() => !SongCatcher.cur.audioEl.paused);
  await p.click('#chStop');
  ok(recPlaying && await p.evaluate(() => SongCatcher.cur.audioEl.paused), 'Your recording + chords plays the recording itself with the chords, and stops');
  // a looped selection keeps its chords on every pass
  await p.evaluate(() => { SongCatcher.cur.region = { a: 0.3, b: 1.2 }; SongCatcher.cur.idea.view.cursor = 0.3; });
  await p.check('#loop');
  await p.click('#chPlayNotes');
  await p.waitForTimeout(2400); // more than two passes of the 0.9-second loop
  const looped = await p.evaluate(() => ({ lit: document.querySelectorAll('#chStrip .chip.now').length }));
  await p.click('#chStop');
  await p.uncheck('#loop');
  await p.evaluate(() => { SongCatcher.cur.region = null; });
  ok(looped.lit === 1, 'Looping a selection with chords: still playing them (and lighting the chord) after the loop has come round');

  // 5. keeping them: copied, or added to a song's spare lines (never its lyrics)
  await p.click('#chCopy');
  await p.waitForTimeout(200);
  const clip = (await p.evaluate(() => navigator.clipboard.readText().catch(() => ''))).replace(/\r\n/g, '\n'); // the Windows clipboard gives lines back as CRLF
  ok(/^Chords suggested for “.+” \(key C, one chord a bar of 4 beats, about 100 BPM\):\n\| C \| .+ \|\n\| .+ \| C \|$/.test(clip), `Copy as text: "${clip.replace(/\n/g, ' / ')}"`);
  await p.click('#chToSong');
  await p.waitForTimeout(200);
  ok(/not part of a song yet/.test(await p.textContent('#notice')), 'Adding to a song before the idea is part of one says what to do first');
  await p.click('#ideaSong button:has-text("Make it a song")');
  await p.waitForFunction(() => SCCore.view === 'write');
  await p.fill('#wDraft', '[C]Words that must stay as typed');
  await p.waitForTimeout(700);
  await p.click('#nav [data-tab="capture"]');
  await p.waitForFunction(() => SCCore.view === 'home');
  await p.click('#ideaList li button');
  await p.waitForSelector('#edit:not([hidden])');
  // meanwhile another screen writes to the song directly (as a backup's "Download requested" mark does);
  // Write still holds its older copy of the song, which must not be written back over it
  await p.evaluate(async () => { const s = (await SCCore.store.all('songs'))[0]; s.history.push({ id: 'h_marker', at: Date.now(), kind: 'note', text: 'Written by another screen (test)' }); s.exportRequestedAt = 123; await SCCore.store.put('songs', s); });
  await p.click('#chStrip .chip[data-seg="2"]'); // a choice of the user's goes in as chosen
  const added = await chips(p);
  await p.click('#chToSong');
  await p.waitForTimeout(400);
  const song = await p.evaluate(async () => (await SCCore.store.all('songs'))[0]);
  ok(song.history.some((h) => h.id === 'h_marker') && song.exportRequestedAt === 123, 'Adding the chords keeps what another screen stored in the song meanwhile (Write’s older copy is not written back)');
  const want = added.replace(/\*/g, '').split(' ');
  ok(song.draft === '[C]Words that must stay as typed' && song.spare.includes('Chords suggested for') && song.spare.includes(`| ${want.slice(0, 4).join(' | ')} |`) &&
    /Chord suggestions from the captured idea/.test(song.history.map((h) => h.text).join(' ')),
    `Add to the song: the chords (with the one chosen by you) go into its spare lines and history; its lyrics are untouched`);
  await p.click('#notice button:has-text("Open it")');
  await p.waitForFunction(() => SCCore.view === 'write');
  ok((await p.inputValue('#wSpare')).includes(`| ${want.slice(0, 4).join(' | ')} |`), 'In Write they are under "Spare lines and alternate verses"');
  await p.click('#nav [data-tab="capture"]');
  await p.waitForFunction(() => SCCore.view === 'home');
  await p.click('#ideaList li button');
  await p.waitForSelector('#edit:not([hidden])');
  const crc1 = await p.evaluate(async () => { const a = await SCCore.store.get('audio', SongCatcher.cur.idea.id); return SC.crc32(new Uint8Array(a.buf)); });
  ok(crc1 === crc0 && await p.evaluate(() => JSON.stringify(SongCatcher.cur.idea.notes)) === notes0, 'The recording and the notes are exactly as before: chords are only suggested');
  // 6. sheet music: the same tune, tempo, bars and chords in a file notation programs open
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#xXml')]);
  const xmlFile = path.join(OUT, 'tune.musicxml');
  await dl.saveAs(xmlFile);
  const xmlText = fs.readFileSync(xmlFile, 'utf8');
  const parsed = await p.evaluate((t) => { const d = new DOMParser().parseFromString(t, 'application/xml'); return { error: !!d.querySelector('parsererror'), measures: d.querySelectorAll('measure').length, pitched: d.querySelectorAll('note pitch').length, chords: [...d.querySelectorAll('harmony root-step')].map((x) => x.textContent).join(' '), tempo: (d.querySelector('per-minute') || {}).textContent }; }, xmlText);
  ok(dl.suggestedFilename().endsWith('.musicxml') && !parsed.error && parsed.measures === 8 && parsed.pitched >= 26 && parsed.tempo === '100' && parsed.chords.split(' ').length === 8 && /notes are as you corrected them; the rhythm is rounded/.test(await p.textContent('#notice')),
    `Sheet music (MusicXML): a file that parses, ${parsed.measures} bars at ${parsed.tempo} BPM with the chords (${parsed.chords}), and the message says the rhythm is rounded`);

  // 7. short melodies: nothing to suggest yet
  await p.evaluate(async () => { const i = SongCatcher.cur.idea; i.notes = i.notes.slice(0, 3); await SCCore.store.put('ideas', i); });
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#ideaList li button');
  await p.waitForSelector('#edit:not([hidden])');
  ok(/at least four notes/.test(await p.textContent('#chInfo')) && await p.$$eval('#chStrip .chip', (a) => a.length) === 0 && await p.$eval('#chPlayNotes', (b) => b.disabled) && await p.$$eval('#tab .tab-chord', (a) => a.length) === 0,
    'With three notes there is nothing to suggest, and the buttons wait');
  const wide = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  ok(wide, 'Nothing on the Capture screen scrolls sideways on a phone');
  await p.screenshot({ path: path.join(OUT, 'chords.png'), fullPage: true });
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
