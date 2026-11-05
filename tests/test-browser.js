// Browser checks in Chromium (Playwright): the real app, served from song-catcher/, with
// synthesized recordings imported as files or played into a fake microphone. Recording, editing,
// playback, export, backup and restore. Nothing personal is read and nothing leaves this machine.
const assert = require('assert'), fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
const { SR, sing, creakAfter, shape, wav } = require('./synth.js');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) {
  console.error('BROWSER CHECKS NOT RUN: Playwright is not installed. Run "npm install" (it brings Playwright for these checks), then try again.');
  process.exit(2);
}
const ROOT = path.join(__dirname, '..', 'song-catcher');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }

function serve() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'song-catcher-test-'));
  const tenor = shape.map((d) => 57 + d); // A3 to A4
  const takeFile = path.join(tmp, 'Creaky take.wav');
  fs.writeFileSync(takeFile, wav(creakAfter(sing(tenor))));
  const micFile = path.join(tmp, 'mic.wav');
  fs.writeFileSync(micFile, wav(sing(tenor.slice(0, 8))));
  const server = await serve();
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const launch = { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${micFile}`, '--autoplay-policy=no-user-gesture-required'] };
  if (process.env.SONG_CATCHER_CHROMIUM) launch.executablePath = process.env.SONG_CATCHER_CHROMIUM;
  const browser = await chromium.launch(launch);
  const errors = [];
  async function open() {
    const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1100, height: 900 } });
    await context.grantPermissions(['microphone'], { origin: new URL(url).origin });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', (d) => d.accept());
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector('#ver') && document.querySelector('#ver').textContent.length > 0);
    return { context, page };
  }
  const analysed = (page) => page.waitForFunction(() => /^\d+ notes\./.test(document.querySelector('#anaInfo').textContent), null, { timeout: 60000 });
  const noteNames = (page) => page.$eval('#noteText', (e) => e.textContent.replace(/^Notes: /, '').split(' ').filter(Boolean));
  const download = async (page, sel) => { const [d] = await Promise.all([page.waitForEvent('download'), page.click(sel)]); return { name: d.suggestedFilename(), data: fs.readFileSync(await d.path()) }; };
  const want = tenor.map((m) => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][m % 12] + (Math.floor(m / 12) - 1));

  try {
    const { context, page } = await open();
    await check('The app opens at version 0.6.6 with no errors', async () => {
      assert.equal(await page.textContent('#ver'), '0.6.6');
    });
    await check('Importing a recording with a creaky ending finds every sung note plus C2, and the tab shows C2 an octave up', async () => {
      await page.setInputFiles('#fileAudio', takeFile);
      await analysed(page);
      assert.deepEqual(await noteNames(page), [...want, 'C2']);
      const tab = await page.$$eval('#tab text', (ts) => ts.map((t) => t.textContent));
      assert(!tab.includes('?'), 'no question mark in the tab');
      assert.equal(tab.filter((t) => t === '↑').length, 1, 'one up-arrow under the moved note');
      const note = await page.textContent('#tabNote');
      assert.match(note, /1 note \(C2 at \d:\d\d\) is below what the guitar can reach/);
      assert.match(note, /creak, breath or background noise/);
      assert.match(await page.$eval('#tab rect[data-i="15"] title', (t) => t.textContent), /C2 is out of the guitar’s reach at this setting: play it an octave higher \(fret \d+ on the [EADGBe] string\)/);
    });
    await check('The text tab export marks the moved note and keeps the sung names', async () => {
      const { name, data } = await download(page, '#xTab');
      assert.equal(name, 'Creaky take - tab.txt');
      const txt = data.toString('utf8');
      assert.match(txt, /Sung notes:\n {2}A3 B3 C#4/);
      assert.match(txt, /\^ under a note: the guitar plays it an octave higher/);
      assert(!txt.includes('?'));
    });
    await check('The MIDI export is a MIDI file with every note, the low one included', async () => {
      const { data } = await download(page, '#xMidi');
      assert.equal(data.slice(0, 4).toString('latin1'), 'MThd');
      let ons = 0; for (let i = 0; i + 2 < data.length; i++) if (data[i] === 0x90 && data[i + 2] > 0) ons++;
      assert(ons >= 16, 'note-ons: ' + ons);
    });
    await check('Playback runs through the notes and stops', async () => {
      await page.click('#pNotes');
      await page.waitForFunction(() => document.querySelector('#tabHiPlay').getAttribute('visibility') === 'visible', null, { timeout: 10000 });
      await page.click('#pStop');
    });
    await check('Tapping the creak in the tab selects it; Delete removes it and Undo brings it back', async () => {
      await page.click('#tab rect[data-i="15"]', { force: true });
      assert.match(await page.textContent('#selInfo'), /C2/);
      await page.click('#notebar button[data-act="delete"]');
      assert.deepEqual(await noteNames(page), want);
      assert.equal(await page.textContent('#tabNote').then((t) => /can reach/.test(t)), false);
      await page.click('#notebar button[data-act="undo"]');
      assert.deepEqual(await noteNames(page), [...want, 'C2']);
      await page.click('#tab rect[data-i="15"]', { force: true });
      await page.click('#notebar button[data-act="delete"]');
      await page.click('#tab rect[data-i="0"]', { force: true });
      await page.click('#notebar button[data-act="up"]'); // A3 -> A#3, a correction
      assert.deepEqual(await noteNames(page), ['A#3', ...want.slice(1)]);
      await page.waitForFunction(() => /saved/i.test(document.querySelector('#saveState').textContent), null, { timeout: 10000 });
    });
    let backupFile;
    await check('A backup of everything downloads with the corrected notes', async () => {
      await page.click('#goHome');
      await page.waitForSelector('#home:not([hidden])');
      const { name, data } = await download(page, '#btnBackup');
      backupFile = path.join(tmp, name);
      fs.writeFileSync(backupFile, data);
      assert(data.length > 100000, 'the backup holds the recording');
    });
    await context.close();
    await check('Restoring the backup in a fresh browser brings back the recording and every correction', async () => {
      const { context: c2, page: p2 } = await open();
      assert.equal(await p2.$$eval('#ideaList li', (l) => l.length), 0);
      await p2.setInputFiles('#fileRestore', backupFile);
      await p2.waitForFunction(() => document.querySelector('#ideaList li') || !document.querySelector('#edit').hidden, null, { timeout: 30000 });
      if (await p2.$eval('#edit', (e) => e.hidden)) await p2.click('#ideaList li button');
      await p2.waitForFunction(() => document.querySelector('#noteText').textContent.length > 0, null, { timeout: 30000 });
      assert.deepEqual(await noteNames(p2), ['A#3', ...want.slice(1)]);
      assert.equal(await p2.$eval('#analysisMsg', (m) => m.hidden), true, 'the recording is present');
      // Detect again keeps the correction and never brings back the deleted creak
      await p2.click('#btnReanalyze');
      await p2.waitForFunction(() => !document.querySelector('#progress').hidden, null, { timeout: 10000 }).catch(() => {});
      await p2.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 60000 });
      await analysed(p2);
      await p2.waitForFunction(() => !/C2/.test(document.querySelector('#noteText').textContent) && /A#3/.test(document.querySelector('#noteText').textContent), null, { timeout: 30000 });
      await c2.close();
    });
    await check('Recording from a microphone saves the take and finds its notes', async () => {
      const { context: c3, page: p3 } = await open();
      await p3.click('#btnRecord');
      await p3.waitForSelector('#rec:not([hidden])');
      await p3.waitForTimeout(4500);
      await p3.click('#btnStop');
      await analysed(p3);
      const got = await noteNames(p3);
      assert(got.length >= 4, 'notes found: ' + got.join(' '));
      for (const n of got) assert(want.includes(n), 'a sung note: ' + n);
      assert.equal(await p3.$eval('#analysisMsg', (m) => m.hidden), true, 'the recording is stored');
      await c3.close();
    });
    await check('No page errors or console errors during any of it', async () => { assert.deepEqual(errors, []); });
    console.log(count + ' browser checks: ALL PASSED (Chromium ' + browser.version() + ')');
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e.stack || e); process.exitCode = 1; });
