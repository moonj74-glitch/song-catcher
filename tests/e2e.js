// End-to-end test in real Chromium with a fake microphone playing mary.wav.
const { chromium } = require('./pw.js');
const path = require('path');
const SHOTS = process.env.SHOTS || '/tmp/sc-shots';
require('fs').mkdirSync(SHOTS, { recursive: true });
const URL = 'http://localhost:8765/';
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };
const names = (p) => p.evaluate(() => SongCatcher.cur.idea.notes.map((n) => SC.midiName(n.midi)).join(' '));

(async () => {
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + path.join(__dirname, 'mary.wav'), '--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 1200, height: 900 } });
  let page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL);
  await page.screenshot({ path: SHOTS + '/1-home.png' });

  // 1. record ~4.5 s from the fake microphone
  await page.click('#btnRecord');
  await page.waitForSelector('#rec:not([hidden])');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: SHOTS + '/2-recording.png' });
  await page.waitForTimeout(3000);
  await page.click('#btnStop');
  await page.waitForSelector('#edit:not([hidden])');
  await page.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0, null, { timeout: 20000 });
  const rec1 = await names(page);
  console.log('      recorded notes:', rec1);
  ok(/E4 D4 C4 D4 E4/.test(rec1), 'Recording from microphone finds the melody (E D C D E ...)');
  const dur = await page.evaluate(() => SongCatcher.cur.idea.duration);
  ok(dur > 4 && dur < 5.5, 'Recording length about 4.5 s (got ' + dur.toFixed(2) + ')');
  await page.screenshot({ path: SHOTS + '/3-editor.png', fullPage: true });

  // 2. edit: click the first note, split, merge, raise
  const before = await page.evaluate(() => SongCatcher.cur.idea.notes.length);
  const pt = await page.evaluate(() => {
    const n = SongCatcher.cur.idea.notes[0];
    const cv = document.querySelector('#roll').getBoundingClientRect();
    const zoom = SongCatcher.cur.idea.view.zoom;
    // find vertical position by scanning the canvas logic: use the exposed range via a click test below
    return { x: cv.left + ((n.start + n.end) / 2) * zoom, start: n.start, end: n.end, midi: n.midi, top: cv.top };
  });
  // locate the row: try y values until the note becomes selected
  let selected = false;
  for (let y = pt.top + 2; y < pt.top + 600 && !selected; y += 7) {
    await page.mouse.click(pt.x, y);
    selected = await page.evaluate(() => !!SongCatcher.cur.sel && SongCatcher.cur.sel === SongCatcher.cur.idea.notes[0].id);
  }
  ok(selected, 'Clicking a note on the grid selects it');
  await page.click('[data-act="split"]');
  ok(await page.evaluate(() => SongCatcher.cur.idea.notes.length) === before + 1, 'Split makes two notes');
  await page.click('[data-act="merge"]');
  ok(await page.evaluate(() => SongCatcher.cur.idea.notes.length) === before, 'Merge joins them again');
  await page.click('[data-act="up"]');
  const firstAfter = await page.evaluate(() => { const n = SongCatcher.cur.idea.notes[0]; return { m: SC.midiName(n.midi), e: n.edited }; });
  ok(firstAfter.m === 'F4' && firstAfter.e, 'Half step up changes E4 to F4 and marks it checked');
  await page.click('[data-act="undo"]');
  ok(await page.evaluate(() => SC.midiName(SongCatcher.cur.idea.notes[0].midi)) === 'E4', 'Undo restores E4');
  await page.click('[data-act="redo"]');
  // drag the second note's end to make it longer is covered by unit logic; check tab exists
  const tabTexts = await page.$$eval('#tab text', (t) => t.map((x) => x.textContent));
  ok(tabTexts.length > 10, 'Guitar tab is drawn');
  // playback
  await page.click('#pBoth');
  await page.waitForTimeout(1200);
  const tr = await page.textContent('#timeRead');
  await page.click('#pStop');
  ok(/^0:0?[0-9]/.test(tr) && !tr.startsWith('0:00.0 /'), 'Playback moves the playhead (' + tr.trim() + ')');
  await page.waitForTimeout(600); // allow autosave
  ok((await page.textContent('#saveState')).includes('Saved'), 'Autosave shows Saved on this device');

  // 3. reload and resume: edits must survive
  await page.reload();
  await page.waitForSelector('#home:not([hidden])');
  await page.screenshot({ path: SHOTS + '/4-home-after.png' });
  await page.click('#resume button');
  await page.waitForSelector('#edit:not([hidden])');
  const after = await page.evaluate(() => { const n = SongCatcher.cur.idea.notes[0]; return SC.midiName(n.midi) + (n.edited ? '*' : ''); });
  ok(after === 'F4*', 'After reopening, the edited note is still F4 and checked (' + after + ')');

  // 4. detect again keeps checked notes
  await page.click('#btnReanalyze');
  await page.waitForFunction(() => document.querySelector('#progress').hidden);
  ok(await page.evaluate(() => SC.midiName(SongCatcher.cur.idea.notes[0].midi)) === 'F4', 'Detect again keeps the note you checked');

  // 5. export a Song Catcher copy
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#xCopy')]);
  const copyPath = SHOTS + '/copy.json';
  await dl.saveAs(copyPath);
  ok(require('fs').statSync(copyPath).size > 50000, 'Song Catcher copy downloaded (' + require('fs').statSync(copyPath).size + ' bytes)');
  ok((await page.textContent('#exportState')).includes('requested') && !(await page.textContent('#exportState')).includes('confirmed it'), 'Export status says download requested, not confirmed');
  await page.waitForTimeout(700);
  const [dla] = await Promise.all([page.waitForEvent('download'), page.click('#xAudio')]);
  ok(/\.wav$/.test(dla.suggestedFilename()), 'Original recording downloads as WAV (' + dla.suggestedFilename() + ')');
  await page.waitForTimeout(700);
  const [dlm] = await Promise.all([page.waitForEvent('download'), page.click('#xMidi')]);
  ok(/\.mid$/.test(dlm.suggestedFilename()), 'MIDI downloads');
  await page.waitForTimeout(700);
  const [dlt] = await Promise.all([page.waitForEvent('download'), page.click('#xTab')]);
  await dlt.saveAs(SHOTS + '/tab.txt');
  console.log(require('fs').readFileSync(SHOTS + '/tab.txt', 'utf8'));

  // 6. delete, then restore from the copy
  page.once('dialog', (d) => d.accept());
  await page.click('#btnDelete');
  await page.waitForSelector('#home:not([hidden])');
  ok(await page.evaluate(() => document.querySelectorAll('#ideaList li').length) === 0, 'Idea deleted');
  await page.setInputFiles('#fileRestore', copyPath);
  await page.waitForSelector('#edit:not([hidden])');
  const restored = await page.evaluate(() => SongCatcher.cur.idea.notes.map((n) => SC.midiName(n.midi)).join(' '));
  ok(restored.startsWith('F4'), 'Restore brings back the recording and edited notes (' + restored + ')');
  const playable = await page.evaluate(() => new Promise((r) => { const a = SongCatcher.cur.audioEl; if (a.readyState >= 1) r(a.duration); else a.onloadedmetadata = () => r(a.duration); setTimeout(() => r(-1), 4000); }));
  ok(playable > 4, 'Restored original audio is playable (' + playable.toFixed(2) + ' s)');
  // restoring the same file again should not duplicate
  await page.click('#goHome');
  await page.setInputFiles('#fileRestore', copyPath);
  await page.waitForTimeout(800);
  await page.click('#goHome');
  ok(await page.evaluate(() => document.querySelectorAll('#ideaList li').length) === 1, 'Restoring the same copy twice does not duplicate it');

  // 7. crash during recording: close the page mid-recording, then recover
  await page.click('#btnRecord');
  await page.waitForTimeout(2600);
  await page.close();
  page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL);
  await page.waitForSelector('#recovery:not([hidden])');
  await page.screenshot({ path: SHOTS + '/5-recovery.png' });
  ok(true, 'Unfinished recording is offered for recovery after the page closed');
  await page.click('#recovery button.primary');
  await page.waitForSelector('#edit:not([hidden])');
  await page.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0, null, { timeout: 20000 });
  const recDur = await page.evaluate(() => SongCatcher.cur.idea.duration);
  ok(recDur > 1.4 && recDur < 3, 'Recovered recording keeps what was captured (' + recDur.toFixed(2) + ' s)');

  // 8. microphone stops sending sound mid-recording
  await page.click('#goHome');
  await page.click('#btnRecord');
  await page.waitForTimeout(1500);
  await page.evaluate(() => SongCatcher.rec.stream.getAudioTracks().forEach((t) => t.stop()));
  await page.waitForSelector('#edit:not([hidden])', { timeout: 10000 });
  const nt = await page.textContent('#notice');
  ok(/stopped/.test(nt) && /saved/.test(nt), 'A clear notice appears when recording stops unexpectedly: "' + nt.replace('OK', '').trim() + '"');

  // 9. import an existing voice memo
  await page.click('#goHome');
  await page.waitForSelector('#home:not([hidden])');
  await page.setInputFiles('#fileAudio', path.join(__dirname, 'mary.wav'));
  await page.waitForSelector('#edit:not([hidden])');
  await page.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0, null, { timeout: 20000 });
  const imp = await names(page);
  ok(imp === 'E4 D4 C4 D4 E4 E4 E4', 'Imported file finds E D C D E E E (' + imp + ')');
  await page.screenshot({ path: SHOTS + '/6-import.png', fullPage: true });
  // 10. import a file the browser cannot decode: it must still be saved
  require('fs').writeFileSync(SHOTS + '/broken.mp3', Buffer.from('not really audio'));
  await page.click('#goHome');
  await page.waitForSelector('#home:not([hidden])');
  await page.setInputFiles('#fileAudio', SHOTS + '/broken.mp3');
  await page.waitForSelector('#edit:not([hidden])');
  await page.waitForFunction(() => document.querySelector('#progress').hidden && !document.querySelector('#analysisMsg').hidden);
  ok((await page.textContent('#analysisMsg')).includes('saved'), 'An unreadable file is still saved, with a clear message');
  // mobile layout
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#goHome');
  await page.screenshot({ path: SHOTS + '/7-phone-home.png', fullPage: true });
  await page.click('#resume button');
  await page.waitForTimeout(500);
  await page.screenshot({ path: SHOTS + '/8-phone-editor.png', fullPage: true });

  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
