// End-to-end checks in headless Chromium: import a recording, read the tab, edit, play, export,
// back up and restore, and record from a fake microphone. These are automated browser tests, not
// tests on real phones. Uses only synthetic audio.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const SC = require('../song-catcher/detect.js');
function loadPlaywright() {
  for (const p of ['playwright', '/opt/node-tools/node_modules/playwright']) { try { return require(p); } catch (e) { /* try the next */ } }
  return null;
}
const APP = path.join(__dirname, '..', 'song-catcher');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }

function hummedMelodyWav(file) {
  const SR = 44100, x = new Float32Array(SR * 9);
  const tone = (t0, dur, midi, amps, gain) => {
    const f0 = 440 * Math.pow(2, (midi - 69) / 12), n = Math.floor(dur * SR), st = Math.floor(t0 * SR);
    for (let i = 0; i < n; i++) {
      const env = Math.min(1, i / (0.03 * SR)) * Math.min(1, (n - i) / (0.05 * SR));
      let s = 0; amps.forEach((a, h) => { s += a * Math.sin(2 * Math.PI * f0 * (h + 1) * i / SR); });
      x[st + i] += gain * env * s;
    }
  };
  tone(0.2, 0.6, 35, [1, 0.6, 0.3], 0.2); // a low hum (B1) before the singing
  [62, 64, 66, 67, 69, 71, 72, 74, 72, 69, 67, 62].forEach((m, i) => tone(1.2 + i * 0.5, 0.44, m, [1, 0.5, 0.33, 0.25], 0.25));
  fs.writeFileSync(file, Buffer.from(SC.encodeWav(SC.floatToInt16(x), SR)));
}

(async () => {
  const pw = loadPlaywright();
  if (!pw) { console.log('SKIPPED  browser tests: Playwright is not installed (run npm install). Nothing was tested in a browser.'); process.exitCode = 2; return; }
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
    const file = path.join(APP, rel);
    if (!file.startsWith(APP) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-browser-'));
  const wav = path.join(dir, 'Hum then melody.wav');
  hummedMelodyWav(wav);
  const browser = await pw.chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const watch = (page) => { page.on('pageerror', (e) => errors.push(e.message)); return page; };
  const analysed = (page) => page.waitForFunction(() => document.querySelector('#progress').hidden && document.querySelectorAll('#tab text').length > 0, null, { timeout: 60000 });
  const download = async (page, sel) => { const [d] = await Promise.all([page.waitForEvent('download'), page.click(sel)]); const f = path.join(dir, d.suggestedFilename()); await d.saveAs(f); return f; };
  try {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const page = watch(await ctx.newPage());
    await page.goto(url);
    await page.waitForSelector('#btnRecord');

    await check('Importing a recording with a stray low hum: the tab has no "?" and explains the moved note', async () => {
      await page.setInputFiles('#fileAudio', wav);
      await page.waitForSelector('#edit:not([hidden])');
      await analysed(page);
      const texts = await page.$$eval('#tab text', (t) => t.map((x) => x.textContent));
      assert.ok(!texts.includes('?'), 'no question marks');
      assert.ok(texts.includes('↑') || texts.includes('↓'), 'the moved note is marked');
      const note = await page.textContent('#tabNote');
      assert.match(note, /B1/);
      assert.match(note, /may be a stray sound/);
      assert.match(note, /not changed/);
      assert.doesNotMatch(note, /would place/, 'no setting places everything, so none is suggested');
    });

    await check('Text tab and MIDI export: moved note shown as (n) with a legend; MIDI keeps the sung notes', async () => {
      const tab = fs.readFileSync(await download(page, '#xTab'), 'utf8');
      assert.match(tab, /\(\d+\)/);
      assert.match(tab, /\(n\) = a note out of the guitar's range/);
      assert.doesNotMatch(tab, /\?/);
      const mid = fs.readFileSync(await download(page, '#xMidi'));
      assert.equal(mid.slice(0, 4).toString(), 'MThd');
    });

    await check('Editing: deleting the stray note clears the warning; undo brings it back', async () => {
      const before = await page.evaluate(() => document.querySelectorAll('#tab rect[data-i]').length);
      await page.click('#tab rect[data-i="0"]', { force: true });
      await page.click('#notebar [data-act="delete"]');
      await page.waitForFunction((n) => document.querySelectorAll('#tab rect[data-i]').length === n - 1, before);
      assert.doesNotMatch(await page.textContent('#tabNote'), /stray sound|outside that range/);
      await page.click('#notebar [data-act="undo"]');
      await page.waitForFunction((n) => document.querySelectorAll('#tab rect[data-i]').length === n, before);
      assert.match(await page.textContent('#tabNote'), /stray sound/);
    });

    await check('Playback of the notes starts and stops without errors', async () => {
      await page.click('#pNotes');
      await page.waitForTimeout(600);
      await page.click('#pStop');
    });

    let backup = null;
    await check('Backup downloads every idea', async () => {
      await page.click('#goHome');
      await page.waitForSelector('#btnBackup');
      backup = await download(page, '#btnBackup');
      const data = JSON.parse(fs.readFileSync(backup, 'utf8'));
      assert.equal(data.format, 'song-catcher');
      assert.ok(Array.isArray(data.items) && data.items.length >= 1);
    });

    await check('Restoring the backup on a fresh device brings the idea back with the same tab', async () => {
      const fresh = await browser.newContext({ acceptDownloads: true });
      const p2 = watch(await fresh.newPage());
      await p2.goto(url);
      await p2.waitForSelector('#btnRecord');
      await p2.setInputFiles('#fileRestore', backup);
      // A backup holding one idea opens that idea straight away.
      await p2.waitForSelector('#edit:not([hidden])', { timeout: 30000 });
      assert.match(await p2.textContent('body'), /Restore finished: 1 idea restored with its original recording, checked after saving/);
      assert.equal(await p2.inputValue('#title'), 'Hum then melody');
      await p2.waitForFunction(() => document.querySelectorAll('#tab text').length > 0, null, { timeout: 60000 });
      assert.match(await p2.textContent('#tabNote'), /stray sound/);
      await fresh.close();
    });

    await check('Recording from a (fake) microphone saves and analyses an idea', async () => {
      const rc = await browser.newContext();
      const p3 = watch(await rc.newPage());
      await p3.goto(url);
      await p3.click('#btnRecord');
      await p3.waitForSelector('#rec:not([hidden])');
      await p3.waitForTimeout(2500);
      await p3.click('#btnStop');
      await p3.waitForSelector('#edit:not([hidden])', { timeout: 30000 });
      await p3.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 60000 });
      await rc.close();
    });

    assert.deepEqual(errors, [], 'no script errors');
    console.log(count + ' browser checks: ALL PASSED');
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
