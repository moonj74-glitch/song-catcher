// Real-browser check (Chromium via Playwright) of import -> detection -> tab -> editing -> playback
// -> exports -> backup -> restore into a fresh browser. Synthetic singing only; no personal files.
const assert = require('assert');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const { SR, sing, melody, BDAY, VOICES, wav } = require('./synth-voice.js');
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('SKIP  browser tests: Playwright is not installed (npm install, then npx playwright install chromium)'); process.exit(0); }

const ROOT = path.join(__dirname, '..', 'song-catcher');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let count = 0;
const step = async (name, fn) => { await fn(); count++; console.log('PASS  ' + name); };

(async () => {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.normalize(path.join(ROOT, p));
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
  }).listen(0);
  const url = `http://127.0.0.1:${server.address().port}/`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-browser-'));
  const base = 67; // soprano Happy Birthday from G4: the case that read an octave high before 0.6.6
  const truth = BDAY.map((s) => base + s);
  const audio = path.join(tmp, 'Soprano test.wav');
  fs.writeFileSync(audio, wav(sing(melody(base, BDAY), VOICES.soprano)));
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  try {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    await page.goto(url);
    await page.waitForFunction(() => window.SongCatcher && window.SCCore);

    await step('importing a recording detects the sung notes at the right octave', async () => {
      await page.setInputFiles('#fileAudio', audio);
      await page.waitForFunction((n) => window.SongCatcher.cur && window.SongCatcher.cur.idea && window.SongCatcher.cur.idea.notes.length >= n, truth.length, { timeout: 60000 });
      const got = await page.evaluate(() => window.SongCatcher.cur.idea.notes.map((n) => n.midi));
      assert.deepEqual(got, truth);
    });
    await step('the guitar tab shows every note (no ?)', async () => {
      const note = await page.textContent('#tabNote');
      assert.doesNotMatch(note, /shown as \?/, note);
    });
    await step('editing: octave buttons move a note, and an unplaceable note explains how to fix it', async () => {
      await page.selectOption('#octave', '0'); // "As sung": one fixed setting, so a far note cannot be placed
      const first = await page.evaluate(() => { const c = window.SongCatcher.cur; c.sel = c.idea.notes[0].id; window.SongCatcher.act('octup'); window.SongCatcher.act('octup'); window.SongCatcher.act('octup'); return c.idea.notes[0].midi; });
      assert.equal(first, base + 36);
      const note = await page.textContent('#tabNote');
      assert.match(note, /shown as \?/);
      assert.match(note, /▲ Octave or ▼ Octave/);
      const back = await page.evaluate(() => { const c = window.SongCatcher.cur; c.sel = c.idea.notes[0].id; for (let i = 0; i < 3; i++) window.SongCatcher.act('octdown'); return c.idea.notes[0].midi; });
      assert.equal(back, base);
      await page.selectOption('#octave', 'auto');
      assert.doesNotMatch(await page.textContent('#tabNote'), /shown as \?/);
    });
    await step('playback of the detected notes starts and stops', async () => {
      await page.click('#pNotes');
      await page.waitForTimeout(400);
      assert.equal(await page.evaluate(() => window.SongCatcher.audio && window.SongCatcher.audio.state), 'running');
      await page.click('#pStop');
    });
    const download = async (selector) => { const d = page.waitForEvent('download'); await page.click(selector); return d; };
    await step('exports: MIDI file and text tab', async () => {
      const mid = await download('#xMidi');
      const midPath = path.join(tmp, mid.suggestedFilename()); await mid.saveAs(midPath);
      assert.equal(fs.readFileSync(midPath).slice(0, 4).toString(), 'MThd');
      const tab = await download('#xTab');
      const tabPath = path.join(tmp, tab.suggestedFilename()); await tab.saveAs(tabPath);
      const text = fs.readFileSync(tabPath, 'utf8');
      assert.match(text, /Standard tuning/);
      assert.doesNotMatch(text.split('\n').find((l) => l.startsWith('e|')), /\?/);
    });
    let backupPath;
    await step('backup of everything downloads', async () => {
      await page.evaluate(() => window.SCCore.saveNow && window.SCCore.saveNow());
      const d = page.waitForEvent('download');
      await page.evaluate(() => window.SCCore.exportBackup());
      const b = await d;
      backupPath = path.join(tmp, b.suggestedFilename()); await b.saveAs(backupPath);
      assert.ok(fs.statSync(backupPath).size > 1000);
    });
    await step('restore into a fresh browser brings back the recording and its notes', async () => {
      const ctx2 = await browser.newContext();
      const p2 = await ctx2.newPage();
      p2.on('pageerror', (e) => errors.push(e.message));
      p2.on('dialog', (d) => d.accept());
      await p2.goto(url);
      await p2.waitForFunction(() => window.SongCatcher && window.SCCore);
      assert.equal(await p2.evaluate(async () => (await window.SCCore.store.all('ideas')).length), 0);
      await p2.setInputFiles('#fileRestore', backupPath);
      for (let t = 0; t < 150 && await p2.evaluate(async () => (await window.SCCore.store.all('ideas')).length) !== 1; t++) await p2.waitForTimeout(200);
      // read plain fields inside the page (stored ideas hold typed arrays that do not serialize out)
      const idea = await p2.evaluate(async () => { const i = (await window.SCCore.store.all('ideas'))[0]; return { id: i.id, midis: i.notes.map((n) => n.midi) }; });
      assert.deepEqual(idea.midis, truth);
      const audioBack = await p2.evaluate(async (id) => { const a = await window.SCCore.store.get('audio', id); return a && a.buf.byteLength; }, idea.id);
      assert.equal(audioBack, fs.statSync(audio).size);
      await ctx2.close();
    });
    await step('recording through the microphone (Chromium fake microphone playing the test file) saves and analyzes a take', async () => {
      const micBrowser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${audio}`, '--autoplay-policy=no-user-gesture-required'] });
      try {
        const c3 = await micBrowser.newContext({ permissions: ['microphone'] });
        const p3 = await c3.newPage();
        p3.on('pageerror', (e) => errors.push(e.message));
        p3.on('dialog', (d) => d.accept());
        await p3.goto(url);
        await p3.waitForFunction(() => window.SongCatcher && window.SCCore);
        await p3.click('#btnRecord');
        await p3.waitForSelector('#btnStop', { state: 'visible', timeout: 15000 });
        await p3.waitForTimeout(4000);
        await p3.click('#btnStop');
        await p3.waitForFunction(() => window.SongCatcher.cur && window.SongCatcher.cur.idea && window.SongCatcher.cur.idea.notes.length >= 5, null, { timeout: 60000 });
        const got = await p3.evaluate(() => window.SongCatcher.cur.idea.notes.map((n) => n.midi));
        // the fake microphone starts at an arbitrary point in the file: check the notes come from the melody's own pitches, at the sung octave
        assert.ok(got.every((m) => truth.includes(m)), `recorded notes ${got.join(' ')}`);
        assert.equal(await p3.evaluate(async () => (await window.SCCore.store.all('audio')).length), 1, 'the recording is stored');
      } finally { await micBrowser.close(); }
    });
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`test-browser: ${count} checks passed (headless desktop Chromium; not a real phone or Safari)`);
})().catch((e) => { console.error('FAIL ', e.message); process.exit(1); });
