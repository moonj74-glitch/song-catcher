// The app in a real browser (Playwright's Chromium), driven through its own buttons and file inputs,
// with synthetic recordings only (tests/synth.js): import and detect, the guitar tab and its ? notes,
// editing with undo, playback, MIDI and text-tab export, backup and restore into an empty browser,
// and recording from a fake microphone. Not a real-device test: no phone, no real microphone.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { chromium } = require('playwright');
const SC = require('../song-catcher/detect.js');
const { SR, make, MELODIES } = require('./synth.js');
const ROOT = path.join(__dirname, '..', 'song-catcher');
let count = 0;
function check(name, ok, detail) { assert.ok(ok, name + (detail ? ' (' + detail + ')' : '')); count++; console.log('PASS  ' + name); }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
function serve() {
  return new Promise((res) => {
    const s = http.createServer((req, rsp) => {
      const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
      if (!p.startsWith(ROOT) || !fs.existsSync(p)) { rsp.writeHead(404); rsp.end(); return; }
      rsp.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(rsp);
    }).listen(0, '127.0.0.1', () => res(s));
  });
}
const wav = (x, file) => { fs.writeFileSync(file, Buffer.from(SC.encodeWav(SC.floatToInt16(x), SR))); return file; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'song-catcher-test-'));
  const humWav = wav(make(MELODIES.high, { vibrato: true, hum: 0.03 }), path.join(dir, 'hum.wav'));
  const strayWav = wav(make(MELODIES.high.slice(0, 7).concat([[38, 0.6]], MELODIES.high.slice(8)), { vibrato: true }), path.join(dir, 'far-note.wav'));
  const micWav = wav(make(MELODIES.low.slice(0, 7)), path.join(dir, 'mic.wav'));
  const server = await serve(), url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${micWav}`, '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async () => {
    const ctx = await browser.newContext({ acceptDownloads: true }), page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message)); page.on('dialog', (d) => d.accept());
    await page.goto(url); await page.waitForSelector('#btnRecord'); return { ctx, page };
  };
  // waits for a new detection to finish (the editor's note area is shared, so clear it first)
  const fresh_ = (page) => page.evaluate(() => { document.querySelector('#anaInfo').textContent = ''; });
  const detected = (page) => page.waitForFunction(() => /\d+ notes\./.test(document.querySelector('#anaInfo').textContent), null, { timeout: 120000 });
  const noteText = (page) => page.textContent('#noteText');
  const tabMarks = (page) => page.$$eval('#tab text', (ts) => ts.filter((t) => t.textContent === '?').length);
  try {
    const { ctx, page } = await open();
    // ---- import a high voice with 60 Hz hum: the case that used to show ?
    await page.setInputFiles('#fileAudio', humWav); await detected(page);
    check('an imported recording with mains hum: the melody\'s notes only', (await noteText(page)) === 'Notes: G4 G4 D5 D5 E5 E5 D5 C5 C5 B4 B4 A4 A4 G4', await noteText(page));
    check('no ? on the guitar tab, and the tab note does not mention any', (await tabMarks(page)) === 0 && !/shown as \?/.test(await page.textContent('#tabNote')));
    check('the analysis note says how many quiet sounds were left out', /Left out \d+ quiet sound/.test(await page.textContent('#anaInfo')), await page.textContent('#anaInfo'));
    // ---- edit and undo
    await page.click('#tab rect[data-i="0"]'); await page.click('[data-act="up"]');
    const raised = await noteText(page); await page.click('[data-act="undo"]');
    check('a note can be raised a half step and the change undone', /^Notes: G#4 /.test(raised) && /^Notes: G4 /.test(await noteText(page)), raised);
    // ---- playback
    await page.click('#pNotes'); await page.waitForTimeout(600); await page.click('#pStop');
    check('the detected notes play and stop without errors', errors.length === 0, errors.join('; '));
    // ---- export
    const dl = async (sel) => { const [d] = await Promise.all([page.waitForEvent('download'), page.click(sel)]); return fs.readFileSync(await d.path()); };
    const midi = await dl('#xMidi');
    check('MIDI export is a MIDI file', midi.slice(0, 4).toString() === 'MThd');
    const text = (await dl('#xTab')).toString();
    check('text tab export has every note placed (no ?)', /e\|/.test(text) && !/\?/.test(text.split('\n').slice(4).join('\n')), text.slice(0, 120));
    // ---- a real note far from the melody still shows ?, with guidance
    await page.click('#goHome'); await fresh_(page); await page.setInputFiles('#fileAudio', strayWav); await detected(page);
    const tn = await page.textContent('#tabNote'); console.log('      notes: ' + await noteText(page));
    check('a loud note far below the melody is kept and shown as ?, with what to do about it', (await tabMarks(page)) === 1 && /shown as \?/.test(tn) && /octave or more away from the rest of the melody/.test(tn), tn);
    // ---- backup, then restore into an empty browser
    await page.click('#goHome');
    const backup = await dl('#btnBackup'), backupFile = path.join(dir, 'backup.json'); fs.writeFileSync(backupFile, backup);
    const j = JSON.parse(backup.toString());
    check('the backup holds both ideas', j.format === 'song-catcher' && j.items.length === 2, j.items && j.items.length);
    const fresh = await open();
    await fresh.page.setInputFiles('#fileRestore', backupFile);
    await fresh.page.waitForFunction(() => document.querySelectorAll('#ideaList li').length === 2, null, { timeout: 30000 });
    await fresh.page.reload(); await fresh.page.waitForFunction(() => document.querySelectorAll('#ideaList li').length === 2, null, { timeout: 30000 });
    await fresh.page.click('#ideaList li:nth-child(2)'); await fresh.page.waitForFunction(() => /^Notes: /.test(document.querySelector('#noteText').textContent), null, { timeout: 60000 });
    const restored = await noteText(fresh.page); await fresh.page.click('#goHome');
    check('restored into an empty browser, both ideas are there after a reload, notes intact', ['Notes: G4 G4 D5 D5 E5 E5 D5 C5 C5 B4 B4 A4 A4 G4', 'Notes: G4 G4 D5 D5 E5 E5 D5 D2 C5 C5 B4 B4 A4 A4 G4'].includes(restored), restored);
    // ---- record from a fake microphone
    await fresh_(fresh.page); await fresh.page.click('#btnRecord'); await fresh.page.waitForTimeout(3500); await fresh.page.click('#btnStop'); await detected(fresh.page);
    const rec = await noteText(fresh.page);
    check('a recording from the (fake) microphone is saved and its notes found', /^Notes: A2 /.test(rec), rec);
    check('no page errors anywhere', errors.length === 0, errors.join('; '));
    await fresh.ctx.close(); await ctx.close();
  } finally { await browser.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(`${count} browser checks: ALL PASSED`);
})().catch((e) => { console.error('FAIL ', e && e.message || e); process.exit(1); });
