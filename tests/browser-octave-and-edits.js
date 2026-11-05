// End-to-end checks in a real browser (Chromium through Playwright): record a synthetic sung melody
// through a fake microphone, then edit, play, export, back up and restore it. No personal files.
// Complements browser-workflow.js with corrections, octave guidance and a breathy recording.
// Uses the Playwright-managed Chromium, or the one named by SONG_CATCHER_CHROMIUM (or CHROMIUM_EXECUTABLE).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const SC = require('../song-catcher/detect.js');
const { sing } = require('./synth.js');

const ROOT = path.join(__dirname, '..', 'song-catcher');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }

function serve() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

(async () => {
  let chromium;
  try { ({ chromium } = require('playwright')); } catch (e) {
    console.error('FAIL  Playwright is not installed. Run "npm ci" first.'); process.exit(1);
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'song-catcher-test-'));
  // A sung melody, C4 D4 E4 F4 G4 A4, at 48 kHz like most microphones, with a little room noise.
  const melody = [60, 62, 64, 65, 67, 69];
  const wavPath = path.join(tmp, 'melody.wav');
  const x = sing(melody, { sr: 48000, noise: 0.01, lead: 0.6, tail: 1.5 });
  fs.writeFileSync(wavPath, Buffer.from(SC.encodeWav(SC.floatToInt16(x), 48000)));
  const seconds = x.length / 48000;

  const server = await serve();
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  let chromiumPath = process.env.SONG_CATCHER_CHROMIUM || process.env.CHROMIUM_EXECUTABLE;
  // The fake microphone plays one file per browser launch.
  const launch = (wav) => chromium.launch(Object.assign({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}%noloop`, '--autoplay-policy=no-user-gesture-required'],
  }, chromiumPath ? { executablePath: chromiumPath } : {}));
  let browser, failure;
  try { browser = await launch(wavPath); } catch (e) { failure = e; }
  // Like browser-workflow.js: fall back to a preinstalled Chromium when Playwright has none of its own.
  if (!browser && !chromiumPath && fs.existsSync('/opt/pw-browsers/chromium')) {
    chromiumPath = '/opt/pw-browsers/chromium';
    try { browser = await launch(wavPath); } catch (e) { failure = e; }
  }
  if (!browser) {
    console.error('FAIL  Could not start Chromium: ' + String(failure && failure.message).split('\n')[0]);
    console.error('      Run "npx playwright install chromium", or set SONG_CATCHER_CHROMIUM to a Chrome or Chromium binary.');
    server.close(); process.exit(1);
  }
  const errors = [];
  const open = async () => {
    const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' });
    await context.grantPermissions(['microphone']);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    await page.goto(url);
    await page.waitForSelector('#btnRecord');
    return { context, page };
  };
  const download = async (page, click) => {
    const [d] = await Promise.all([page.waitForEvent('download'), click()]);
    const file = path.join(tmp, d.suggestedFilename());
    await d.saveAs(file);
    return { name: d.suggestedFilename(), file };
  };
  const notesText = (page) => page.$eval('#noteText', (e) => e.textContent);
  const tabMarks = (page) => page.$$eval('#tab text', (ts) => ts.filter((t) => t.textContent === '?').length);

  try {
    const { context, page } = await open();
    let backupFile;

    await check('Recording through the microphone saves an idea and finds the sung notes', async () => {
      await page.click('#btnRecord');
      await page.waitForSelector('#btnStop', { state: 'visible' });
      await page.waitForTimeout(Math.ceil(seconds * 1000) + 300);
      await page.click('#btnStop');
      await page.waitForFunction(() => /^Notes: /.test(document.querySelector('#noteText').textContent), null, { timeout: 30000 });
      assert.equal(await notesText(page), 'Notes: ' + melody.map(SC.midiName).join(' '));
    });

    await check('The guitar tab places every note (no ?) and says so plainly', async () => {
      assert.equal(await tabMarks(page), 0);
      const note = await page.$eval('#tabNote', (e) => e.textContent);
      assert(/Standard tuning/.test(note) && !/shown as \?/.test(note), note);
    });

    await check('Editing: an octave change shows in the notes and tab, and undo restores it', async () => {
      await page.click('#tab rect[data-i="0"]');
      await page.click('#notebar button[data-act="octup"]');
      assert.equal(await notesText(page), 'Notes: C5 ' + melody.slice(1).map(SC.midiName).join(' '));
      await page.click('#notebar button[data-act="undo"]');
      assert.equal(await notesText(page), 'Notes: ' + melody.map(SC.midiName).join(' '));
    });

    await check('A note pushed out of the guitar range shows ? with guidance on fixing it', async () => {
      await page.selectOption('#octave', '0'); // "As sung": the tab reaches E2 to G5
      await page.click('#tab rect[data-i="5"]');
      for (let i = 0; i < 2; i++) await page.click('#notebar button[data-act="octup"]'); // A4 -> A6
      assert.equal(await tabMarks(page), 1);
      const note = await page.$eval('#tabNote', (e) => e.textContent);
      assert(/1 note \(A6\) is shown as \?/.test(note), note);
      assert(/caught in the wrong octave: select it in the note grid and use ▲ Octave or ▼ Octave/.test(note), note);
      for (let i = 0; i < 2; i++) await page.click('#notebar button[data-act="undo"]');
      await page.selectOption('#octave', 'auto');
      assert.equal(await tabMarks(page), 0);
    });

    await check('A correction is kept when the recording is detected again', async () => {
      await page.click('#tab rect[data-i="2"]');
      await page.click('#notebar button[data-act="down"]'); // E4 -> D#4, marked as corrected
      assert.notEqual(await page.$eval('#selInfo', (e) => e.textContent), 'No note selected');
      await page.click('#btnReanalyze'); // shows #progress at once and hides it when detection has finished
      await page.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 30000 });
      assert.equal(await page.$eval('#selInfo', (e) => e.textContent), 'No note selected', 'detection ran again');
      assert.equal(await notesText(page), 'Notes: C4 D4 D#4 F4 G4 A4');
    });

    await check('Playback of the notes starts and stops', async () => {
      await page.click('#pNotes');
      await page.waitForFunction(() => document.querySelector('#tabHiPlay')?.getAttribute('visibility') === 'visible', null, { timeout: 5000 });
      await page.click('#pStop');
      await page.waitForFunction(() => document.querySelector('#tabHiPlay')?.getAttribute('visibility') !== 'visible', null, { timeout: 5000 });
    });

    await check('Exports: MIDI file, text tab and original recording', async () => {
      const midi = await download(page, () => page.click('#xMidi'));
      assert.equal(fs.readFileSync(midi.file).subarray(0, 4).toString(), 'MThd');
      const tab = await download(page, () => page.click('#xTab'));
      const txt = fs.readFileSync(tab.file, 'utf8');
      assert(/Standard tuning/.test(txt) && /C4\s+D4\s+D#4/.test(txt), txt);
      assert(!/^e\|.*\?/m.test(txt), 'text tab has a ?');
      const wav = await download(page, () => page.click('#xAudio'));
      assert.equal(fs.readFileSync(wav.file).subarray(0, 4).toString(), 'RIFF');
    });

    await check('Backup of everything downloads a Song Catcher backup file', async () => {
      await page.click('#goHome');
      await page.waitForSelector('#btnBackup', { state: 'visible' });
      const b = await download(page, () => page.click('#btnBackup'));
      backupFile = b.file;
      assert(/^Song Catcher backup .*\.json$/.test(b.name), b.name);
      assert(fs.statSync(backupFile).size > 10000, 'backup holds the recording');
    });
    await context.close();

    await check('Restore into a fresh browser brings back the idea with its correction', async () => {
      const { context: c2, page: p2 } = await open();
      await p2.setInputFiles('#fileRestore', backupFile);
      // A backup with a single idea opens it straight away.
      await p2.waitForFunction(() => /^Notes: /.test(document.querySelector('#noteText').textContent), null, { timeout: 15000 });
      assert.equal(await notesText(p2), 'Notes: C4 D4 D#4 F4 G4 A4');
      await p2.click('#goHome');
      await p2.waitForFunction(() => document.querySelectorAll('#ideaList li').length === 1, null, { timeout: 5000 });
      // Restoring the same file again adds nothing.
      await p2.setInputFiles('#fileRestore', backupFile);
      await p2.waitForTimeout(1500);
      await p2.click('#goHome');
      assert.equal(await p2.$$eval('#ideaList li', (l) => l.length), 1);
      await c2.close();
    });

    // The reported problem: a breathy high voice (C5 to C6) used to come out scattered across octaves
    // (version 0.6.5 read this one as C3 E5 A3 G3 C#5...), which is how the tab came to show ?.
    await browser.close();
    const breathy = [72, 76, 79, 84, 81, 79, 76, 72];
    const wav2 = path.join(tmp, 'breathy.wav');
    const y = sing(breathy, { sr: 48000, noise: 0.14, lead: 0.6, tail: 1.5 }); // about the same as 0.1 after analysis drops the top half of the band
    fs.writeFileSync(wav2, Buffer.from(SC.encodeWav(SC.floatToInt16(y), 48000)));
    browser = await launch(wav2);
    await check('Breathy high voice through the microphone: right octave, no ? in the tab', async () => {
      const { page: p3 } = await open();
      await p3.click('#btnRecord');
      await p3.waitForSelector('#btnStop', { state: 'visible' });
      await p3.waitForTimeout(Math.ceil((y.length / 48000) * 1000) + 300);
      await p3.click('#btnStop');
      await p3.waitForFunction(() => /^Notes: /.test(document.querySelector('#noteText').textContent), null, { timeout: 30000 });
      const got = (await notesText(p3)).replace('Notes: ', '').split(' ');
      const sung = new Set(breathy.map(SC.midiName));
      assert(got.length >= breathy.length - 1, got.join(' '));
      for (const n of got) assert(sung.has(n), n + ' was not sung: ' + got.join(' '));
      assert.equal(await tabMarks(p3), 0);
      assert(/plays 1 octave lower than you sang/.test(await p3.$eval('#tabNote', (e) => e.textContent)));
    });

    await check('No page errors', async () => { assert.deepEqual(errors, []); });
    console.log(count + ' browser checks: ALL PASSED');
  } catch (e) {
    console.error('FAIL  ' + (e && e.message || e));
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
