// Full song (prototype), one light pass through the real page: import a synthetic stereo song (a centred melody over
// a C Am F G progression at the sides), find the notes in the isolated vocal, find and edit the chord track, download
// the instrumental, and check the stored original is unchanged. Chromium, synthetic audio; runs its own server on 8790.
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const SC = require('../song-catcher/detect.js');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-fullsong');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(path.join(__dirname, '..', 'song-catcher')), PORT = 8790;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]), f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); fs.createReadStream(f).pipe(r);
});
// the same song as test-split.js
const SR = 22050, hz = (m) => 440 * Math.pow(2, (m - 69) / 12), len = 8.4;
function tones(notes, amp) {
  const x = new Float32Array(Math.round(len * SR));
  for (const [m, a, b] of notes) for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) {
    const t = i / SR, env = Math.min(1, (t - a) / 0.02, (b - t) / 0.02), ph = 2 * Math.PI * hz(m) * t;
    x[i] += amp * env * (Math.sin(ph) + 0.3 * Math.sin(2 * ph) + 0.1 * Math.sin(3 * ph));
  }
  return x;
}
const prog = [[48, 52, 55], [45, 48, 52], [41, 45, 48], [43, 47, 50]], sideL = [], sideR = [];
prog.forEach(([a, b, c], i) => { const t0 = 0.2 + i * 2, t1 = t0 + 2; sideL.push([a, t0, t1], [c, t0, t1]); sideR.push([b, t0, t1]); });
const tune = [64, 67, 64, 60, 69, 72, 69, 64, 65, 69, 72, 69, 67, 71, 74, 67];
const v = tones(tune.map((m, i) => [m, 0.25 + i * 0.5, 0.65 + i * 0.5]), 0.2), l = tones(sideL, 0.25), r = tones(sideR, 0.25);
const n = v.length, wav = Buffer.alloc(44 + n * 4);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 4, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
wav.writeUInt32LE(SR, 24); wav.writeUInt32LE(SR * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 4, 40);
for (let i = 0; i < n; i++) { wav.writeInt16LE(Math.round((v[i] + l[i]) * 32767), 44 + i * 4); wav.writeInt16LE(Math.round((v[i] + r[i]) * 32767), 46 + i * 4); }
const SONG = path.join(OUT, 'synthetic stereo song.wav'); fs.writeFileSync(SONG, wav);
const sha = (b) => require('crypto').createHash('sha256').update(Buffer.from(b)).digest('hex');

(async () => {
  await new Promise((res) => server.listen(PORT, res));
  const browser = await chromium.launch();
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1200, height: 900 } });
  const p = await context.newPage(), errors = [];
  p.on('pageerror', (e) => errors.push(e.message)); let sayYes = true, asked = ''; p.on('dialog', (d) => { asked = d.message(); return sayYes ? d.accept() : d.dismiss(); });
  await p.goto(`http://localhost:${PORT}/`);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  const ready = () => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 60000 });
  const stored = () => p.evaluate(async () => Array.from(new Uint8Array((await SCCore.store.get('audio', SongCatcher.cur.idea.id)).buf)));
  const notes = () => p.evaluate(() => SongCatcher.cur.idea.notes.map((x) => x.midi).join(' '));

  await p.setInputFiles('#fileAudio', SONG);
  await ready();
  const orig = sha(await stored());
  ok(orig === sha(wav), 'The imported song is stored byte for byte as the original file');
  ok(await p.isVisible('#fullSongCard'), 'The Full song (prototype) card is shown for the imported song');
  const mixNotes = await notes();
  await p.check('#vocalFocus');
  await p.evaluate(() => { SongCatcher.cur.idea.analyzedAt = 0; });
  await p.click('#btnStartOver');
  await ready();
  const vocalNotes = await notes();
  ok(vocalNotes === tune.join(' '), `With "Find the notes in the isolated vocal": ${vocalNotes.split(' ').map((m) => SC.midiName(+m)).join(' ')} (the mix gave ${mixNotes.split(' ').length} notes)`);
  ok(await p.evaluate(() => SongCatcher.cur.idea.vocalFocus === true), 'The choice is kept with the idea (absent when off, as before)');

  await p.click('#fsChords');
  await p.waitForSelector('#fsTrack .fs-row', { timeout: 30000 });
  const rows = () => p.$$eval('#fsTrack .fs-row', (rs) => rs.map((r) => ({ chord: r.querySelector('select').value, start: +r.querySelector('input').value })));
  let t = await rows();
  const heard = t.filter((x) => x.chord !== 'N');
  ok(heard.map((x) => x.chord).join(' ') === 'C Am F G' && heard.slice(1).every((x, i) => Math.abs(x.start - [2.2, 4.2, 6.2][i]) <= 0.25), `Chord track: ${t.map((x) => x.chord + '@' + x.start).join(', ')}`);
  await p.selectOption('#fsTrack .fs-row:nth-child(2) select', 'C');
  await p.fill('#fsTrack .fs-row:nth-child(2) input', '3');
  await p.dispatchEvent('#fsTrack .fs-row:nth-child(2) input', 'change');
  t = await rows();
  const end0 = await p.$eval('#fsTrack .fs-row:nth-child(1) .fs-end', (r) => r.textContent.trim());
  ok(t[1].chord === 'C' && t[1].start === 3 && end0 === 's to 3.0 s', `A chord can be changed and its start moved, and the chord before it now ends there (${t.map((x) => x.chord + '@' + x.start).join(', ')}; first ends "${end0}")`);

  // a time box left empty puts its time back instead of moving the change to the start
  await p.fill('#fsTrack .fs-row:nth-child(2) input', ''); await p.dispatchEvent('#fsTrack .fs-row:nth-child(2) input', 'change');
  ok((await rows())[1].start === 3 && (await p.inputValue('#fsTrack .fs-row:nth-child(2) input')) === '3.0', 'An empty start time is put back, not read as 0');
  // a missed change can be added (Split) and a wrong one taken out (Remove); each neighbour keeps the time
  const n0 = (await rows()).length, ends = () => p.$$eval('#fsTrack .fs-row .fs-end', (es) => es.map((e) => e.textContent.trim()));
  await p.click('#fsTrack .fs-row:nth-child(4) button:has-text("Split")');
  const sp = await rows(), spEnds = await ends(), focused = await p.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label'));
  ok(sp.length === n0 + 1 && sp[3].chord === sp[4].chord && sp[4].start === 7.3 && spEnds[3] === 's to 7.3 s' && spEnds[4] === 's to 8.4 s' && focused === 'Chord 5',
    `Split makes a chord two at its middle, and the new one has the keyboard focus (${sp.map((x) => x.chord + '@' + x.start).join(', ')}; focus "${focused}")`);
  await p.selectOption('#fsTrack .fs-row:nth-child(5) select', 'D');
  await p.click('#fsTrack .fs-row:nth-child(5) button:has-text("Remove")');
  const rm = await rows(), rmEnds = await ends();
  ok(rm.length === n0 && rm[3].chord === 'G' && rmEnds[3] === 's to 8.4 s', `Remove takes a chord out and the one before it runs on to its end (${rm.map((x) => x.chord + '@' + x.start).join(', ')}; last ends "${rmEnds[3]}")`);
  // finding the chords again would replace your changes: it asks first, and No keeps them
  sayYes = false; asked = '';
  await p.click('#fsChords'); await p.waitForTimeout(300); sayYes = true;
  const keptAfterNo = await rows();
  ok(/replaces the chord track/.test(asked) && keptAfterNo[1].chord === 'C' && keptAfterNo[1].start === 3 && keptAfterNo.length === n0 && !(await p.isDisabled('#fsChords')),
    `Finding the chords again asks before replacing an edited track, and No keeps it ("${asked.slice(0, 60)}…")`);

  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#fsInst')]);
  const file = path.join(OUT, d.suggestedFilename()); await d.saveAs(file);
  const got = fs.readFileSync(file);
  ok(/instrumental \(prototype\)\.wav$/.test(d.suggestedFilename()) && got.readUInt16LE(22) === 1 && Math.abs(got.readUInt32LE(40) / 2 / got.readUInt32LE(24) - len) < 0.05, `The instrumental downloads as a labelled WAV of the whole song (${(got.readUInt32LE(40) / 2 / got.readUInt32LE(24)).toFixed(2)} s at ${got.readUInt32LE(24)} Hz): "${d.suggestedFilename()}"`);
  await p.click('#fsPlay'); await p.waitForTimeout(400);
  const playing = await p.evaluate(() => [SongCatcher.playing, SongCatcher.cur.audioEl && !SongCatcher.cur.audioEl.paused]);
  await p.selectOption('#fsTrack .fs-row:nth-child(3) select', 'Dm'); await p.waitForTimeout(100);
  const after = await p.evaluate(() => SongCatcher.playing);
  ok(playing[0] === 'orig+chords' && playing[1] && after === '', `The recording plays with the chord track (${playing[0]}), and editing a chord stops it (now "${after}")`);
  await p.selectOption('#fsTrack .fs-row:nth-child(3) select', 'F');
  // the row that is sounding lights up, with the recording and with the chord track alone
  const lit = () => p.$$eval('#fsTrack .fs-row', (rs) => rs.map((r, i) => r.classList.contains('now') && r.getAttribute('aria-current') === 'true' ? i : -1).filter((i) => i >= 0));
  await p.click('#fsPlay'); await p.waitForTimeout(500);
  const withRec = await lit(), recT = await p.evaluate(() => SongCatcher.cur.audioEl.currentTime), segNow = (await rows()).findIndex((x, i, all) => recT >= x.start && (i === all.length - 1 || recT < all[i + 1].start));
  await p.click('#fsStop'); await p.waitForTimeout(100);
  ok(withRec.length === 1 && withRec[0] === segNow && !(await lit()).length, `While the recording plays with the chord track, the chord sounding at ${recT.toFixed(2)} s is lit (row ${withRec[0] + 1}), and Stop clears it`);
  await p.click('#fsPlayChords'); await p.waitForTimeout(500);
  const alone = await p.evaluate(() => [SongCatcher.playing, SongCatcher.cur.audioEl.paused]), aloneLit = await lit();
  ok(alone[0] === 'chords' && alone[1] && aloneLit.length === 1, `"Chord track only" plays the chords without the recording (${alone[0]}, recording paused: ${alone[1]}) and lights the sounding row (row ${aloneLit[0] + 1})`);
  await p.selectOption('#fsTrack .fs-row:nth-child(3) select', 'Dm'); await p.waitForTimeout(100);
  ok((await p.evaluate(() => SongCatcher.playing)) === '' && !(await lit()).length, 'Editing a chord stops the chord track playing alone too, and nothing stays lit');
  await p.selectOption('#fsTrack .fs-row:nth-child(3) select', 'F');
  for (const width of [320, 390]) {
    await p.setViewportSize({ width, height: 800 }); await p.waitForTimeout(150);
    const w = await p.evaluate(() => {
      const bad = [];
      document.querySelectorAll('#fsTrack .fs-row').forEach((row, i) => row.querySelectorAll('select, input, button').forEach((c) => {
        c.scrollIntoView({ block: 'center' });
        const r = c.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (r.left < 0 || r.right > innerWidth || r.width < 40 || r.height < 24 || hit !== c) bad.push(`row ${i + 1} ${c.tagName.toLowerCase()} ${Math.round(r.left)}-${Math.round(r.right)} x${Math.round(r.height)}${hit !== c ? ' covered' : ''}`);
      }));
      return { sw: document.documentElement.scrollWidth, iw: innerWidth, rows: document.querySelectorAll('#fsTrack .fs-row').length, bad };
    });
    ok(w.sw <= w.iw && w.rows >= 4 && !w.bad.length, `At ${width} points wide the ${w.rows} generated chord rows fit (page ${w.sw} of ${w.iw}), and every chord, start-time, Split and Remove control is on screen, at least 40×24 and tappable` + (w.bad.length ? ': ' + w.bad.join('; ') : ''));
  }
  // a tap at 320 points reaches the control: change the last chord there and put it back
  await p.setViewportSize({ width: 320, height: 800 });
  await p.click('#fsTrack .fs-row:nth-child(4) input'); // a real pointer press lands on the time box (Playwright checks nothing covers it)
  await p.selectOption('#fsTrack .fs-row:nth-child(4) select', 'Em');
  ok((await rows())[3].chord === 'Em', 'At 320 points a chord in the generated track can be changed');
  await p.selectOption('#fsTrack .fs-row:nth-child(4) select', 'G');
  await p.setViewportSize({ width: 1200, height: 900 });

  // keeping it: into the song's spare lines (the existing path for chord suggestions; nothing new is stored with the idea)
  await p.click('#ideaSong button:has-text("Make it a song")');
  await p.waitForFunction(() => SCCore.view === 'write');
  await p.fill('#wDraft', '[C]Words that must stay as typed'); await p.waitForTimeout(700);
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
  await p.click('#ideaList li button'); await p.waitForSelector('#edit:not([hidden])');
  const kept = await rows();
  await p.click('#fsToSong'); await p.waitForTimeout(400);
  const song = await p.evaluate(async () => (await SCCore.store.all('songs'))[0]);
  const lines = (song.spare || '').split('\n').filter((x) => /–/.test(x));
  ok(kept.length === t.length && kept[1].chord === 'C' && kept[1].start === 3, 'The edited chord track is still there after going to Write and back');
  ok(/^Chord track of “.+” \(heard in the instrumental; Song Catcher prototype/.test(song.spare) && lines.length === t.length && /\bC$/.test(lines[1]) && song.draft === '[C]Words that must stay as typed',
    `"Add chord track to the song" puts the edited track in its spare lines, lyrics untouched: ${lines.join(' / ')}`);
  ok(await p.evaluate(() => !('chordTrack' in SongCatcher.cur.idea)), 'Nothing new is stored with the idea for the chord track');
  ok(sha(await stored()) === orig, 'After detecting, splitting, finding chords, downloading and adding to a song, the stored original is unchanged');
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close(); server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
