// Browser check of the main workflow in real Chromium (Playwright), with synthetic audio only:
// record (fake microphone), import a recording, read the notes and tab, edit the title, play,
// export MIDI and tab, back up, delete, restore. Serves song-catcher/ on localhost; writes nothing
// outside a temporary browser profile.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', 'song-catcher');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }

function serve() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function launch() {
  const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
  try { return await chromium.launch({ args }); } catch (e) {
    // Playwright's own browser is not installed: use one given explicitly or found on this machine.
    const exe = process.env.SONG_CATCHER_CHROMIUM || '/opt/pw-browsers/chromium';
    if (!fs.existsSync(exe)) throw new Error('No Chromium for the browser tests. Run "npx playwright install chromium" or set SONG_CATCHER_CHROMIUM. (' + e.message.split('\n')[0] + ')');
    return chromium.launch({ args, executablePath: exe });
  }
}

/* A WAV file: a melody of voice-like tones (C5..A5) over 60 Hz mains hum. */
function wav(notes, hum) {
  const sr = 22050, len = 0.42, gap = 0.08, secs = 0.6 + notes.length * (len + gap);
  const x = new Float32Array(Math.round(secs * sr));
  notes.forEach((m, k) => {
    const f0 = 440 * Math.pow(2, (m - 69) / 12), s0 = Math.round((0.3 + k * (len + gap)) * sr);
    let ph = 0;
    for (let i = 0; i < len * sr; i++) {
      const t = i / sr; ph += (2 * Math.PI * f0 * Math.pow(2, (0.35 * Math.sin(2 * Math.PI * 5.5 * t)) / 12)) / sr;
      let v = 0; for (let h = 1; h <= 8; h++) v += Math.sin(h * ph) / (h * h * 0.6 + 0.4);
      x[s0 + i] += 0.15 * Math.min(1, t / 0.03, (len - t) / 0.05) * v;
    }
  });
  for (let i = 0; i < x.length; i++) x[i] += hum * Math.sin((2 * Math.PI * 60 * i) / sr);
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2);
  return b;
}

async function download(page, click) {
  const [d] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: d.suggestedFilename(), data: fs.readFileSync(await d.path()) };
}

(async () => {
  const server = await serve();
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await launch();
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  const HIGH = [72, 74, 76, 77, 79, 77, 76, 74, 72, 76, 79, 81];
  try {
    await page.goto(url);
    await check('The app opens without errors and shows the capture screen', async () => {
      await page.waitForSelector('#btnRecord', { state: 'visible' });
      assert(String(await page.textContent('#ver')).includes(require('../package.json').version)); // the version shown is the package version
      assert.deepStrictEqual(errors, []);
    });

    await check('Recording from a (fake) microphone saves an idea and finds notes', async () => {
      await page.click('#btnRecord');
      await page.waitForSelector('#btnStop:not([disabled])');
      await page.waitForTimeout(2500);
      await page.click('#btnStop');
      await page.waitForSelector('#edit:not([hidden])', { timeout: 30000 });
      await page.waitForFunction(() => document.querySelector('#analysisMsg') && !/Finding the notes/i.test(document.querySelector('#analysisMsg').textContent), null, { timeout: 30000 });
      assert.deepStrictEqual(errors, []);
      await page.click('#goHome');
    });

    await check('An imported recording with mains hum gives the sung notes, all placed on the guitar', async () => {
      await page.setInputFiles('#fileAudio', { name: 'Hum test.wav', mimeType: 'audio/wav', buffer: wav(HIGH, 0.02) });
      await page.waitForSelector('#edit:not([hidden])', { timeout: 30000 });
      await page.waitForFunction(() => /no capo/.test(document.querySelector('#tabNote').textContent), null, { timeout: 30000 });
      const note = await page.textContent('#tabNote');
      assert.ok(!/shown as \?/.test(note), note);
      assert.match(note, /1 octave lower/);
      const tabText = await page.$eval('#tab', (svg) => svg.textContent);
      assert.ok(!tabText.includes('?'), 'the tab shows "?"');
    });

    await check('The title can be changed, and playback starts and stops', async () => {
      await page.fill('#title', 'Harbor tune');
      await page.click('#pNotes');
      await page.waitForTimeout(400);
      await page.click('#pStop');
      assert.deepStrictEqual(errors, []);
    });

    await check('MIDI and tab exports contain the melody, with no "?" in the tab', async () => {
      const midi = await download(page, () => page.click('#xMidi'));
      assert.strictEqual(midi.data.subarray(0, 4).toString(), 'MThd');
      const tab = await download(page, () => page.click('#xTab'));
      const text = tab.data.toString('utf8');
      assert.match(text, /Standard tuning/);
      assert.match(text, /C5 +D5 +E5 +F5 +G5/);
      assert.ok(!/\|.*\?/.test(text), 'a tab row contains "?"');
    });

    let backup;
    await check('A backup can be made, the idea deleted and restored with its title and notes', async () => {
      await page.click('#goHome');
      backup = await download(page, () => page.click('#btnBackup'));
      assert.match(backup.data.toString('utf8', 0, 200), /song-catcher/);
      await page.click('#ideaList >> text=Harbor tune');
      await page.waitForSelector('#edit:not([hidden])');
      await page.click('#btnDelete');
      await page.waitForSelector('#home:not([hidden])');
      assert.strictEqual(await page.locator('#ideaList >> text=Harbor tune').count(), 0);
      await page.setInputFiles('#fileRestore', { name: backup.name, mimeType: 'application/json', buffer: backup.data });
      await page.waitForSelector('#ideaList >> text=Harbor tune', { timeout: 30000 });
      await page.click('#ideaList >> text=Harbor tune');
      await page.waitForFunction(() => /no capo/.test(document.querySelector('#tabNote').textContent), null, { timeout: 30000 });
      const tab = await download(page, () => page.click('#xTab'));
      assert.match(tab.data.toString('utf8'), /C5 +D5 +E5 +F5 +G5/);
      assert.deepStrictEqual(errors, []);
    });
    console.log(`${count} browser workflow checks: ALL PASSED`);
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => { console.error('FAIL ', e && e.stack || e); process.exit(1); });
