// End to end in real Chromium: record from a fake microphone, edit, the ? guidance, playback,
// every export, a full backup and a restore into a fresh browser profile. The microphone plays a
// synthetic soprano with 60 Hz mains hum (tests/real-voice.js); no personal files are used.
// Needs Playwright with Chromium (npm install, or a preinstalled copy).
const assert = require('assert'), fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const SC = require('../song-catcher/detect.js');
const V = require('./real-voice.js');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('SKIP  browser tests: Playwright is not installed (npm install)'); process.exit(2); }

const ROOT = path.join(__dirname, '..', 'song-catcher');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-browser-'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let count = 0, fails = 0;
async function check(name, fn) {
  try { await fn(); count++; console.log('PASS  ' + name); } catch (e) { fails++; console.log('FAIL  ' + name + '\n      ' + (e && e.message)); }
}

(async () => {
  // the app's own files, served as they are
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${server.address().port}/`;

  // E5 D5 C5 D5 E5 E5 E5 sung by a soprano, over 60 Hz hum, then silence (the fake microphone loops it)
  const opening = [76, 74, 72, 74, 76, 76, 76];
  const mic = V.hum(V.sing(V.melody(opening), { formants: [800, 1150, 2900], lead: 0.4, tail: 1.6 }), 60, 0.02);
  const wav = path.join(TMP, 'soprano-with-hum.wav');
  fs.writeFileSync(wav, Buffer.from(SC.encodeWav(SC.floatToInt16(mic), V.SR)));

  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + wav, '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async () => {
    const context = await browser.newContext({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 1200, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', (d) => d.accept());
    await page.goto(BASE);
    await page.waitForSelector('#home:not([hidden])');
    return { context, page };
  };
  const save = async (page, button) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
    const file = path.join(TMP, dl.suggestedFilename());
    await dl.saveAs(file);
    return file;
  };
  const notes = (page) => page.evaluate(() => SongCatcher.cur.idea.notes.map((n) => SC.midiName(n.midi)).join(' '));
  const saved = (page) => page.waitForFunction(() => document.querySelector('#saveState').textContent.includes('Saved'));

  let { context, page } = await open();
  const sung = 'E5 D5 C5 D5 E5 E5 E5';

  await check('Recording: the fake microphone is recorded, saved and its notes found', async () => {
    await page.click('#btnRecord');
    await page.waitForSelector('#rec:not([hidden])');
    await page.waitForTimeout(4700);
    await page.click('#btnStop');
    await page.waitForSelector('#edit:not([hidden])');
    await page.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0, null, { timeout: 30000 });
    const got = await notes(page);
    assert.ok(got.startsWith(sung), 'notes: ' + got);
    const d = await page.evaluate(() => SongCatcher.cur.idea.duration);
    assert.ok(d > 4 && d < 6.5, 'length ' + d);
  });
  await check('Through the hum, the tab places every note (no ?) an octave below the soprano', async () => {
    const tabText = await page.$$eval('#tab text', (t) => t.map((x) => x.textContent));
    assert.ok(!tabText.includes('?'), 'tab: ' + tabText.join(' '));
    assert.match(await page.textContent('#tabNote'), /1 octave lower than you sang/);
    assert.doesNotMatch(await page.textContent('#tabNote'), /shown as \?/);
  });

  await check('Editing: choose a note, half step up, undo, redo, delete and undo', async () => {
    const box = await page.evaluate(() => SongCatcher.noteBox(0));
    await page.mouse.click((box.x0 + box.x1) / 2, box.y);
    assert.ok(await page.evaluate(() => SongCatcher.cur.sel === SongCatcher.cur.idea.notes[0].id), 'the first note is chosen');
    await page.click('[data-act="up"]');
    assert.deepEqual(await page.evaluate(() => { const n = SongCatcher.cur.idea.notes[0]; return [SC.midiName(n.midi), n.edited]; }), ['F5', true]);
    await page.click('[data-act="undo"]');
    assert.ok((await notes(page)).startsWith('E5 '));
    await page.click('[data-act="redo"]');
    assert.ok((await notes(page)).startsWith('F5 '));
    const n = await page.evaluate(() => SongCatcher.cur.idea.notes.length);
    const b1 = await page.evaluate(() => SongCatcher.noteBox(1)); // undo and redo leave nothing chosen
    await page.mouse.click((b1.x0 + b1.x1) / 2, b1.y);
    await page.click('[data-act="delete"]');
    assert.equal(await page.evaluate(() => SongCatcher.cur.idea.notes.length), n - 1);
    await page.click('[data-act="undo"]');
    assert.equal(await page.evaluate(() => SongCatcher.cur.idea.notes.length), n);
    await saved(page);
  });

  await check('A note out of reach shows ?, the guidance explains it, and tapping the ? chooses it for Delete', async () => {
    // with the guitar set to play an octave lower than sung, raise the last note two octaves
    // (E7): far above the melody, as a beep or a bird would be
    await page.selectOption('#octave', '-1');
    const last = await page.evaluate(() => SongCatcher.cur.idea.notes.length - 1);
    const b2 = await page.evaluate((i) => SongCatcher.noteBox(i), last); // a 5 s take fits on screen
    await page.mouse.click((b2.x0 + b2.x1) / 2, b2.y);
    await page.click('[data-act="octup"]'); await page.click('[data-act="octup"]');
    assert.equal(await page.evaluate((i) => SC.midiName(SongCatcher.cur.idea.notes[i].midi), last), 'E7');
    const tabText = await page.$$eval('#tab text', (t) => t.map((x) => x.textContent));
    assert.ok(tabText.includes('?'));
    const note = await page.textContent('#tabNote');
    if (process.env.SHOW_GUIDANCE) console.log('      ' + note);
    assert.match(note, /E7\) is shown as \?/);
    assert.match(note, /far from the rest of your melody/);
    assert.match(note, /Choosing “2 octaves lower”/);
    assert.match(note, /▲ Octave or ▼ Octave/);
    await page.evaluate((i) => { SongCatcher.cur.sel = null; document.querySelector(`#tab rect[data-i="${i}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true })); }, last);
    assert.ok(await page.evaluate((i) => SongCatcher.cur.sel === SongCatcher.cur.idea.notes[i].id, last), 'tapping the ? chooses that note');
    await page.click('[data-act="delete"]');
    assert.ok(!(await page.$$eval('#tab text', (t) => t.map((x) => x.textContent))).includes('?'));
    await saved(page);
  });

  await check('Playback: playing both moves the playhead, and Stop stops it', async () => {
    const before = await page.textContent('#timeRead');
    await page.click('#pBoth');
    await page.waitForTimeout(1200);
    assert.ok(await page.evaluate(() => !!document.querySelector('#pStop')), 'stop button');
    const during = await page.textContent('#timeRead');
    await page.click('#pStop');
    assert.notEqual(during.trim(), before.trim(), `time ${before} -> ${during}`);
  });

  let copyFile;
  await check('Exports: text tab, MIDI, original recording and a Song Catcher copy', async () => {
    const tabFile = await save(page, '#xTab');
    const txt = fs.readFileSync(tabFile, 'utf8');
    assert.match(txt, /Standard tuning \(E A D G B E\)/); assert.match(txt, /Guitar plays 1 octave lower than sung/); assert.doesNotMatch(txt, /\? =/);
    assert.equal(fs.readFileSync(await save(page, '#xMidi')).subarray(0, 4).toString(), 'MThd');
    const audio = fs.readFileSync(await save(page, '#xAudio'));
    assert.equal(audio.subarray(0, 4).toString(), 'RIFF');
    copyFile = await save(page, '#xCopy');
    const copy = JSON.parse(fs.readFileSync(copyFile, 'utf8'));
    assert.equal(copy.format, 'song-catcher'); assert.equal(copy.items.length, 1);
  });

  const edited = await notes(page);
  await check('Edits survive a reload of the page', async () => {
    await page.reload(); await page.waitForSelector('#home:not([hidden])');
    await page.click('#ideaList button.open');
    await page.waitForSelector('#edit:not([hidden])');
    assert.equal(await notes(page), edited);
    assert.ok(await page.evaluate(() => SongCatcher.cur.idea.notes[0].edited));
  });

  let backupFile;
  await check('Backup: a full backup is downloaded with the idea and its recording', async () => {
    await page.click('#goHome'); await page.waitForSelector('#home:not([hidden])');
    backupFile = await save(page, '#btnBackup');
    const b = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
    assert.equal(b.format, 'song-catcher'); assert.equal(b.kind, 'backup'); assert.equal(b.items.length, 1);
  });
  await context.close();

  await check('Restore: a fresh browser gets the idea back with every correction and the recording', async () => {
    ({ context, page } = await open());
    await page.setInputFiles('#fileRestore', backupFile);
    await page.waitForSelector('#edit:not([hidden])', { timeout: 20000 }); // one idea restored: it opens
    assert.equal(await notes(page), edited);
    assert.ok(await page.evaluate(() => SongCatcher.cur.idea.notes[0].edited && SongCatcher.cur.idea.cleared.length >= 1), 'checked marks and deletions kept');
    assert.ok(await page.evaluate(() => !!SongCatcher.cur.audioEl), 'the recording is there');
    assert.equal(fs.readFileSync(await save(page, '#xAudio')).subarray(0, 4).toString(), 'RIFF');
  });
  await check('Detect again after the restore keeps the corrections and does not bring the deleted note back', async () => {
    await page.click('#btnReanalyze');
    await page.waitForTimeout(500);
    await page.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 30000 });
    assert.equal(await notes(page), edited);
  });
  await check('Restoring the same backup again adds no duplicate', async () => {
    await page.click('#goHome'); await page.waitForSelector('#home:not([hidden])');
    await page.setInputFiles('#fileRestore', backupFile);
    await page.waitForSelector('#edit:not([hidden])');
    assert.match(await page.textContent('#notice'), /already/i);
    await page.click('#goHome'); await page.waitForSelector('#home:not([hidden])');
    assert.equal(await page.$$eval('#ideaList button.open', (b) => b.length), 1);
  });
  await check('No errors in the page', async () => { assert.deepEqual(errors, []); });

  await context.close(); await browser.close(); server.close();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${count} browser checks passed` + (fails ? `, ${fails} FAILED` : ': ALL PASSED'));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL  browser test stopped: ' + (e && e.stack)); process.exit(1); });
