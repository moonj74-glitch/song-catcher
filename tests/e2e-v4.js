// Song Catcher 0.4.0 — phone and real-voice improvements, tested in Chromium (with iPhone emulation).
const { chromium, devices } = require('./pw.js');
const path = require('path'), fs = require('fs');
const OUT = process.env.SHOTS || '/tmp/claude-0/sc-v4';
fs.mkdirSync(OUT, { recursive: true });
const URL = 'http://localhost:8765/';
const MARY = path.join(__dirname, 'mary.wav');
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };
const section = (t) => console.log('\n== ' + t);
const noticeText = async (p) => (await p.textContent('#notice')).replace(/OK$/, '').trim();
const ready = (p) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 20000 });

async function open(browser, opts, init) {
  const context = await browser.newContext(Object.assign({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 1200, height: 900 } }, opts || {}));
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(URL);
  await page.waitForSelector('#home:not([hidden])');
  return { context, page };
}

(async () => {
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'],
  });

  /* ------------------------------------------------------------ */
  section('1. Recording rides out a brief audio interruption');
  let { context, page } = await open(browser);
  await page.click('#btnRecord');
  await page.waitForSelector('#rec:not([hidden])');
  await page.waitForTimeout(1200);
  await page.evaluate(() => SongCatcher.audio.suspend()); // like iPhone briefly pausing audio
  await page.waitForTimeout(400);
  ok(await page.evaluate(() => SongCatcher.rec.active), 'Recording is still going after a brief interruption');
  await page.waitForTimeout(1200);
  await page.click('#btnStop');
  await ready(page);
  let t = await noticeText(page);
  ok(/briefly interrupted once/.test(t), 'Afterwards it says honestly that a moment may be missing: "' + t + '"');
  const d1 = await page.evaluate(() => SongCatcher.cur.idea.duration);
  ok(d1 > 2.2, `The recording kept going (${d1.toFixed(2)} s saved)`);

  section('1b. A long interruption (like a phone call) stops and keeps what was captured');
  await page.click('#goHome');
  await page.click('#btnRecord');
  await page.waitForSelector('#rec:not([hidden])');
  await page.waitForTimeout(1200);
  await page.evaluate(() => { const a = SongCatcher.audio; a.resume = () => Promise.resolve(); a.suspend(); }); // audio cannot come back
  await page.waitForSelector('#edit:not([hidden])', { timeout: 8000 });
  await ready(page);
  t = await noticeText(page);
  ok(/device paused audio/.test(t) && /is saved on this device/.test(t), 'Stops with a clear message and saves what was captured: "' + t.slice(0, 140) + '…"');
  ok(page.errors.length === 0, 'No script errors' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  await context.close();

  /* ------------------------------------------------------------ */
  section('2. Drift is explained in the editor');
  ({ context, page } = await open(browser));
  await page.setInputFiles('#fileAudio', path.join(__dirname, 'drift.wav'));
  await ready(page);
  const nn = await page.evaluate(() => SongCatcher.cur.idea.notes.map((n) => SC.midiName(n.midi)).join(' '));
  ok(nn === 'C4 D4 E4 F4 G4 F4 E4 D4 C4 D4 E4 E4 D4 D4 C4 C4', 'A recording that drifts 140 cents flat gives the right notes in the app (' + nn + ')');
  ok(/drifted by about \d+ cents/.test(await page.textContent('#anaInfo')), 'The editor explains the drift: "' + (await page.textContent('#anaInfo')).match(/Your pitch drifted[^.]*\./)[0] + '"');
  await context.close();

  /* ------------------------------------------------------------ */
  section('3. iPhone: touch-sized notes, Share or Save to Files, Home Screen advice');
  const shareStub = () => {
    window.__shared = [];
    navigator.canShare = (d) => !!(d && d.files && d.files.length);
    navigator.share = async (d) => { window.__shared.push({ name: d.files[0].name, size: d.files[0].size, type: d.files[0].type }); };
  };
  ({ context, page } = await open(browser, Object.assign({}, devices['iPhone 13'], { permissions: ['microphone'], acceptDownloads: true }), shareStub));
  ok(await page.isVisible('#iosNote') && /Add to Home Screen/.test(await page.textContent('#iosNote')), 'In an ordinary Safari tab, the Home Screen advice is shown');
  await page.screenshot({ path: OUT + '/iphone-home.png', fullPage: false });
  await page.setInputFiles('#fileAudio', MARY);
  await ready(page);
  ok((await page.evaluate(() => SongCatcher.rowHeight)) === 22, 'Note rows are taller on a touch screen (22 px instead of 15)');
  // tap just below a note, outside its drawn bar but within finger reach
  const b = await page.evaluate(() => SongCatcher.noteBox(2));
  await page.evaluate(() => { SongCatcher.cur.sel = null; });
  await page.tap('#roll', { position: await page.evaluate(([bb]) => { const r = document.querySelector('#roll').getBoundingClientRect(); return { x: (bb.x0 + bb.x1) / 2 - r.left, y: bb.y - r.top + 11 + 5 }; }, [b]) });
  ok(await page.evaluate(() => SongCatcher.cur.sel === SongCatcher.cur.idea.notes[2].id), 'A finger tap just off the note still selects it');
  await page.screenshot({ path: OUT + '/iphone-editor.png', fullPage: false });
  // share after exporting a copy
  await page.click('#xCopy');
  await page.waitForFunction(() => /Share or Save to Files/.test(document.querySelector('#notice').textContent));
  ok(/if no download appears/.test(await noticeText(page)), 'After exporting, the message offers the iPhone share sheet');
  await page.click('#notice button.primary');
  await page.waitForFunction(() => window.__shared.length > 0);
  const sh = await page.evaluate(() => window.__shared[0]);
  ok(/Song Catcher copy\.json$/.test(sh.name) && sh.size > 300000, `Share sends the complete copy (${sh.name}, ${sh.size} bytes)`);
  await page.click('#xAudio');
  await page.waitForFunction(() => /Share or Save to Files/.test(document.querySelector('#notice').textContent) && /\.wav/.test(document.querySelector('#notice').textContent));
  await page.click('#notice button.primary');
  await page.waitForFunction(() => window.__shared.length > 1);
  ok((await page.evaluate(() => window.__shared[1].size)) === fs.statSync(MARY).size, 'Sharing the original recording sends exactly the original file');
  await page.click('#goHome');
  await page.waitForSelector('#unbacked:not([hidden])');
  ok(/^Your idea has no checked copy outside this browser yet\.$/.test(await page.textContent('#unbacked')), 'Home screen counts ideas with no checked copy: "' + (await page.textContent('#unbacked')) + '"');
  ok(page.errors.length === 0, 'No script errors' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  await context.close();

  // installed on the Home Screen: no advice banner
  ({ context, page } = await open(browser, Object.assign({}, devices['iPhone 13'], { permissions: ['microphone'] }), () => { Object.defineProperty(navigator, 'standalone', { get: () => true }); }));
  ok(await page.isHidden('#iosNote'), 'Opened from the Home Screen: the advice is not shown');
  await context.close();

  // desktop: no banner, no share button, normal row height
  ({ context, page } = await open(browser, null, shareStub));
  ok(await page.isHidden('#iosNote'), 'On a computer: no iPhone advice');
  await page.setInputFiles('#fileAudio', MARY);
  await ready(page);
  ok((await page.evaluate(() => SongCatcher.rowHeight)) === 15, 'On a computer: normal note rows');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#xMidi')]);
  ok(/\.mid$/.test(dl.suggestedFilename()) && !(await page.isVisible('#notice button.primary')), 'On a computer: plain download, no share button');
  await context.close();

  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
