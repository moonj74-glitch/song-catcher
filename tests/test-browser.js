// Browser checks in headless Chromium (Playwright): recording through a simulated microphone,
// importing, detection, the guitar tab, editing with undo, playback, exports, backup and
// restore into a fresh browser profile. Audio is synthetic (tests/synth.js); the simulated
// microphone plays a WAV file. These are automated checks, not tests on a real phone.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { render, wav, VOICE, tuneAt } = require('./synth.js');

let chromium;
try { ({ chromium } = require('playwright')); } catch (e) {
  console.error('Browser checks need Playwright. Run: npm install && npx playwright install chromium');
  process.exit(1);
}

const ROOT = path.join(__dirname, '..', 'song-catcher');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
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

const MELODY = tuneAt(72); // C5 to G5 and back: a high voice
let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'song-catcher-test-'));
  const hummy = render(MELODY, { harm: VOICE, vib: 0.006, hum: 0.05, gap: 0.3 });
  const humWav = path.join(tmp, 'melody-with-hum.wav');
  fs.writeFileSync(humWav, wav(hummy.samples, hummy.sr));
  const mic = render(MELODY, { harm: VOICE, vib: 0.006, hum: 0.05, gap: 0.3, sr: 48000, lead: 0.5 });
  const micWav = path.join(tmp, 'microphone.wav');
  fs.writeFileSync(micWav, wav(mic.samples, mic.sr));

  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${micWav}%noloop`, '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  async function newPage() {
    const ctx = await browser.newContext({ permissions: ['microphone'], acceptDownloads: true, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    page.setDefaultTimeout(30000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base);
    await page.waitForFunction(() => window.SCCore && window.SCCore.store);
    return { ctx, page };
  }
  const ideas = (page) => page.evaluate(async () => (await window.SCCore.store.all('ideas')).map((i) => ({ id: i.id, midis: i.notes.map((n) => n.midi), edited: i.notes.filter((n) => n.edited).length, analyzedAt: i.analyzedAt })));
  // Polls an async check in the page (stored data is read through the app's own store).
  async function until(page, fn, arg, ms = 60000) {
    const end = Date.now() + ms;
    for (;;) {
      if (await page.evaluate(fn, arg)) return;
      if (Date.now() > end) throw new Error('timed out waiting for ' + fn.toString().slice(0, 120));
      await page.waitForTimeout(150);
    }
  }
  async function analysed(page) {
    await until(page, async () => (await window.SCCore.store.all('ideas')).some((i) => i.analyzedAt > 0 && i.notes.length > 0));
    await page.waitForFunction(() => document.querySelector('#progress') && document.querySelector('#progress').hidden && document.querySelector('#tabNote').textContent.length > 0);
  }
  async function downloaded(page, click) {
    const [d] = await Promise.all([page.waitForEvent('download'), page.click(click)]);
    return { name: d.suggestedFilename(), bytes: fs.readFileSync(await d.path()) };
  }

  try {
    const { ctx, page } = await newPage();
    await check('imported recording with background hum: only the sung notes, no ? in the tab, the person is told', async () => {
      await page.setInputFiles('#fileAudio', humWav);
      await page.waitForSelector('#edit:not([hidden])');
      await analysed(page);
      const [idea] = await ideas(page);
      assert.deepStrictEqual(idea.midis, MELODY);
      assert.ok(!(await page.textContent('#tab')).includes('?'), 'tab has no ?');
      assert.ok(!/shown as \?/.test(await page.textContent('#tabNote')));
      assert.match(await page.textContent('#notice'), /Ignored \d+ steady background sound/);
    });
    await check('text tab and MIDI exports', async () => {
      const t = await downloaded(page, '#xTab');
      const text = t.bytes.toString('utf8');
      assert.ok(/C5\s+D5\s+E5\s+F5\s+G5/.test(text), text);
      assert.ok(!text.includes('?'));
      const m = await downloaded(page, '#xMidi');
      assert.strictEqual(m.bytes.slice(0, 4).toString(), 'MThd');
    });
    await check('editing with undo: mark all checked, then undo', async () => {
      await page.click('[data-act="check"]');
      await until(page, async () => (await window.SCCore.store.all('ideas'))[0].notes.every((n) => n.edited));
      await page.click('[data-act="undo"]');
      await until(page, async () => (await window.SCCore.store.all('ideas'))[0].notes.every((n) => !n.edited));
    });
    await check('playback of the notes and the recording starts and stops without errors', async () => {
      const before = errors.length;
      await page.click('#pNotes'); await page.waitForTimeout(600); await page.click('#pStop');
      await page.click('#pOrig'); await page.waitForTimeout(600); await page.click('#pStop');
      assert.strictEqual(errors.length, before, errors.join('\n'));
    });
    let backup;
    await check('backup of everything downloads and restores into a fresh browser with the same notes', async () => {
      await page.click('#goHome');
      await page.waitForSelector('#home:not([hidden])');
      backup = await downloaded(page, '#btnBackup');
      const file = path.join(tmp, backup.name);
      fs.writeFileSync(file, backup.bytes);
      const before = await ideas(page);
      const fresh = await newPage();
      assert.strictEqual((await ideas(fresh.page)).length, 0);
      await fresh.page.setInputFiles('#fileRestore', file);
      await until(fresh.page, async () => (await window.SCCore.store.all('ideas')).length === 1 && (await window.SCCore.store.all('audio')).length === 1);
      const after = await ideas(fresh.page);
      assert.deepStrictEqual(after.map((i) => i.midis), before.map((i) => i.midis));
      const audio = await fresh.page.evaluate(async () => (await window.SCCore.store.all('audio')).length);
      assert.strictEqual(audio, 1, 'the original recording came back too');
      await fresh.ctx.close();
    });
    await ctx.close();

    await check('recording through a (simulated) microphone with hum: saved, detected, tab without ?', async () => {
      const { ctx: c2, page: p2 } = await newPage();
      await p2.click('#btnRecord');
      await p2.waitForSelector('#rec:not([hidden])');
      await p2.waitForTimeout(Math.ceil(mic.samples.length / mic.sr * 1000) + 800);
      await p2.click('#btnStop');
      await p2.waitForSelector('#edit:not([hidden])', { timeout: 30000 });
      await analysed(p2);
      const [idea] = await ideas(p2);
      // The simulated microphone starts at an arbitrary point, so the first note can be cut short.
      const tail = idea.midis.slice(-8);
      assert.deepStrictEqual(tail, MELODY.slice(-8), idea.midis.join(','));
      assert.ok(idea.midis.every((m) => m >= 60), 'no hum notes: ' + idea.midis.join(','));
      assert.ok(!(await p2.textContent('#tab')).includes('?'));
      await c2.close();
    });
    assert.deepStrictEqual(errors, [], errors.join('\n'));
    console.log(count + ' browser checks: ALL PASSED');
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e.stack); process.exitCode = 1; });
