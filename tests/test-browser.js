// Browser checks (Chromium via Playwright): record from a simulated microphone, import, edit,
// play back, export (tab, MIDI, audio), back up, restore into an empty browser, and reload.
// The microphone is Chromium's fake capture device playing a synthetic WAV; no personal audio.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const T = require('./synth.js');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('SKIP  browser checks: Playwright is not installed (npm install, then npx playwright install chromium)'); process.exit(0); }

const ROOT = path.join(__dirname, '..', 'song-catcher');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }

function serve() {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(ROOT, p === '/' ? 'index.html' : p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'song-catcher-test-'));
  const wavPath = path.join(dir, 'Synthetic soprano.wav');
  fs.writeFileSync(wavPath, T.wav(T.sopranoWithNoises(), T.SR));
  const server = await serve();
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + wavPath + '%noloop', '--autoplay-policy=no-user-gesture-required'];
  const browser = await chromium.launch({ args });
  const errors = [];
  const open = async () => {
    const ctx = await browser.newContext({ acceptDownloads: true, permissions: ['microphone'], viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    await page.goto(url);
    await page.waitForSelector('#btnRecord');
    return { ctx, page };
  };
  const tabText = (page) => page.$eval('#tab', (s) => s.textContent);
  const melody = (page) => page.$eval('#noteText', (e) => e.textContent.replace(/^Notes:\s*/, '').trim().split(/\s+/));
  const SUNG = ['A4', 'B4', 'C#5', 'D5', 'E5', 'D5', 'C#5', 'B4'];
  const download = async (page, sel) => { const [d] = await Promise.all([page.waitForEvent('download'), page.click(sel)]); const p = path.join(dir, d.suggestedFilename()); await d.saveAs(p); return p; };

  let { ctx, page } = await open();
  try {
    await check('Version shown is 0.6.6', async () => assert.strictEqual(await page.textContent('#ver'), '0.6.6'));

    await check('Recording from a (simulated) microphone captures the melody with no ? in the tab', async () => {
      await page.click('#btnRecord');
      await page.waitForSelector('#btnStop:not([disabled])');
      await page.waitForTimeout(7600);
      await page.click('#btnStop');
      await page.waitForFunction(() => !document.querySelector('#edit').hidden && /Notes:/.test(document.querySelector('#noteText').textContent), null, { timeout: 60000 });
      const got = await melody(page);
      const tab = await tabText(page);
      assert.ok(!tab.includes('?'), 'tab has ? : ' + tab);
      assert.ok(SUNG.every((n) => got.includes(n)), 'got ' + got.join(' '));
      assert.ok(!got.some((n) => /[0-2]$/.test(n)), 'no very low notes: ' + got.join(' '));
    });

    await check('Importing the same recording as a file gives exactly the sung melody', async () => {
      await page.click('#goHome');
      await page.waitForSelector('#btnRecord');
      await page.setInputFiles('#fileAudio', wavPath);
      await page.waitForFunction(() => !document.querySelector('#edit').hidden && /Notes:/.test(document.querySelector('#noteText').textContent), null, { timeout: 60000 });
      assert.deepStrictEqual(await melody(page), SUNG);
      assert.ok(!(await tabText(page)).includes('?'));
    });

    await check('Editing a note far below the guitar shows an octave-moved fingering with an explanation, not ?', async () => {
      await page.selectOption('#octave', '0');
      await page.click('#roll', { position: { x: 5, y: 5 } }).catch(() => {});
      await page.keyboard.press('ArrowRight');
      for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowDown'); // A4 -> A1, below the low E string
      const got = await melody(page);
      assert.strictEqual(got[0], 'A1', 'edited note: ' + got.join(' '));
      assert.ok(!(await tabText(page)).includes('?'));
      assert.ok(await page.$('#tab [data-fold="12"]'), 'moved note is marked');
      const note = await page.textContent('#tabNote');
      assert.ok(/out of the guitar.s reach/.test(note) && /octave higher/.test(note) && /delete it/.test(note), note);
    });

    await check('Playback runs (notes and original)', async () => {
      const before = await page.textContent('#timeRead');
      await page.click('#pNotes');
      await page.waitForTimeout(900);
      const during = await page.textContent('#timeRead');
      await page.click('#pStop');
      assert.notStrictEqual(during, before, 'time display moves while playing');
      await page.click('#pOrig'); await page.waitForTimeout(500); await page.click('#pStop');
    });

    await check('Exports: text tab marks the moved note, MIDI and audio files are valid', async () => {
      const tab = fs.readFileSync(await download(page, '#xTab'), 'utf8');
      assert.ok(/\d\^/.test(tab) && /\^ after a fret/.test(tab) && !/\?/.test(tab), tab);
      const mid = fs.readFileSync(await download(page, '#xMidi'));
      assert.strictEqual(mid.slice(0, 4).toString(), 'MThd');
      const audio = fs.readFileSync(await download(page, '#xAudio'));
      assert.ok(audio.length > 100000, 'audio export has the recording');
    });

    let backupPath = '';
    await check('Backup includes both ideas and the edit', async () => {
      await page.click('#goHome');
      await page.waitForSelector('#ideaList li');
      backupPath = await download(page, '#btnBackup');
      assert.ok(fs.statSync(backupPath).size > 100000);
    });

    await check('Reload keeps both ideas and the edited note', async () => {
      await page.reload();
      await page.waitForSelector('#ideaList li');
      assert.strictEqual(await page.$$eval('#ideaList li', (l) => l.length), 2);
      await page.click('#ideaList li:first-child button');
      await page.waitForFunction(() => /Notes:/.test(document.querySelector('#noteText').textContent));
      assert.strictEqual((await melody(page))[0], 'A1');
    });

    await check('Restore into an empty browser brings back both ideas, recordings and the edit', async () => {
      const fresh = await open();
      assert.strictEqual(await fresh.page.$$eval('#ideaList li', (l) => l.length), 0);
      await fresh.page.setInputFiles('#fileRestore', backupPath);
      await fresh.page.waitForFunction(() => document.querySelectorAll('#ideaList li').length === 2, null, { timeout: 30000 });
      await fresh.page.click('#ideaList li:first-child button');
      await fresh.page.waitForFunction(() => /Notes:/.test(document.querySelector('#noteText').textContent));
      assert.strictEqual((await melody(fresh.page))[0], 'A1');
      assert.ok(!(await tabText(fresh.page)).includes('?'));
      await fresh.page.click('#pOrig'); await fresh.page.waitForTimeout(400); await fresh.page.click('#pStop');
      await fresh.ctx.close();
    });
    await check('No page errors', async () => assert.deepStrictEqual(errors, []));
  } finally {
    await ctx.close(); await browser.close(); server.close();
  }
  console.log(count + ' browser checks: ALL PASSED');
})().catch((e) => { console.error(e.stack || e); process.exitCode = 1; });
