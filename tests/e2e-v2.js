// Song Catcher 0.2.0 — failure handling and the full round trip into an empty library.
const { chromium } = require('./pw.js');
const path = require('path'), fs = require('fs');
const SC = require('../song-catcher/detect.js');
const OUT = process.env.SHOTS || '/tmp/sc-v2';
fs.mkdirSync(OUT, { recursive: true });
const URL = 'http://localhost:8765/';
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };
const section = (t) => console.log('\n== ' + t);

// Runs before the app: lets the test make storage refuse writes, and keeps every microphone stream.
const INIT = () => {
  window.__fail = {};
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...a) {
    if (window.__fail[this.name]) throw new DOMException('Simulated full storage', 'QuotaExceededError');
    return put.apply(this, a);
  };
  window.__streams = [];
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => { const s = await gum(c); window.__streams.push(s); return s; };
};
const micOff = (p) => p.evaluate(() => window.__streams.every((s) => s.getTracks().every((t) => t.readyState === 'ended')));
const noticeText = async (p) => (await p.textContent('#notice')).replace(/OK$/, '').trim();
const ready = (p) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 20000 });
const snapshot = (p) => p.evaluate(() => JSON.stringify({ t: SongCatcher.cur.idea.title, n: SongCatcher.cur.idea.notes.map((n) => [n.start, n.end, n.midi, !!n.edited]), c: SongCatcher.cur.idea.cleared }));

async function newPage(browser) {
  const context = await browser.newContext({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 1200, height: 900 } });
  await context.addInitScript(INIT);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(URL);
  return { context, page };
}
async function grab(page, click) {
  const [d] = await Promise.all([page.waitForEvent('download'), click()]);
  const file = path.join(OUT, d.suggestedFilename());
  await d.saveAs(file);
  return file;
}

(async () => {
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + path.join(__dirname, 'mary.wav'), '--autoplay-policy=no-user-gesture-required'],
  });

  /* ---------------- 1. recording failures ---------------- */
  section('1. Recording when the device cannot save');
  let { context, page } = await newPage(browser);
  await page.evaluate(() => (window.__fail.sessions = true));
  await page.click('#btnRecord');
  await page.waitForFunction(() => !document.querySelector('#notice').hidden);
  ok(!(await page.evaluate(() => SongCatcher.rec.active)), 'Cannot save at start: recording is not left marked active');
  ok(await micOff(page), 'Cannot save at start: microphone is turned off');
  ok((await page.isVisible('#home')) && /nothing was recorded/.test(await noticeText(page)), 'Clear message: "' + (await noticeText(page)).slice(0, 110) + '…"');
  await page.evaluate(() => (window.__fail = {}));

  // pieces fail mid-recording, but the finished recording can still be stored
  await page.click('#btnRecord');
  await page.waitForTimeout(1300);
  await page.evaluate(() => (window.__fail.chunks = true));
  await page.waitForSelector('#edit:not([hidden])', { timeout: 10000 });
  await ready(page);
  let msg = await noticeText(page);
  let dur = await page.evaluate(() => SongCatcher.cur.idea.duration);
  ok(!(await page.evaluate(() => SongCatcher.rec.active)) && await micOff(page), 'Save failure during recording: recording stops and microphone is released');
  ok(/could not save audio/.test(msg) && /All 0:0\d that was captured is saved/.test(msg), 'Message reports what was really saved: "' + msg + '"');
  ok(dur > 1.0 && dur < 2.5, `Saved recording includes the pieces that failed during recording (${dur.toFixed(2)} s)`);
  await page.evaluate(() => (window.__fail = {}));

  // nothing can be stored at all after the first second
  await page.click('#goHome');
  await page.click('#btnRecord');
  await page.waitForTimeout(1600);
  await page.evaluate(() => { window.__fail.chunks = true; window.__fail.audio = true; window.__fail.ideas = true; });
  await page.waitForFunction(() => !document.querySelector('#home').hidden && /download it now/.test(document.querySelector('#notice').textContent), null, { timeout: 10000 });
  msg = await noticeText(page);
  ok(!(await page.evaluate(() => SongCatcher.rec.active)) && await micOff(page), 'Storage fully failing: recording stops and microphone is released');
  const m = msg.match(/Only (\d:\d\d) of the (\d:\d\d) captured is stored here/);
  ok(!!m, 'Message states only the part really stored: "' + msg.slice(0, 200) + '…"');
  ok(!/All .* is saved|everything captured/i.test(msg), 'Message does not claim everything was saved');
  const rescued = await grab(page, () => page.click('#rescue [data-act="download"]'));
  const rb = fs.readFileSync(rescued);
  const rescuedSecs = (rb.length - 44) / 2 / rb.readUInt32LE(24);
  ok(rb.slice(0, 4).toString() === 'RIFF' && rescuedSecs > 1.4, `Full recording can be downloaded from the page (${path.basename(rescued)}, ${rescuedSecs.toFixed(2)} s)`);
  await page.evaluate(() => (window.__fail = {}));
  await page.click('#notice button:last-child');
  await page.reload();
  await page.waitForSelector('#recovery:not([hidden])');
  const recText = await page.textContent('#recovery');
  ok(/stored on this device/.test(recText), 'The stored part is offered for recovery: "' + recText.split('.')[0] + '."');
  await page.click('#recovery button.primary');
  await ready(page);
  const recDur = await page.evaluate(() => SongCatcher.cur.idea.duration);
  ok(recDur > 0.4 && recDur < rescuedSecs, `Recovered the stored part (${recDur.toFixed(2)} s)`);
  ok(page.errors.length === 0, 'No script errors in failure tests' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  await context.close();

  /* ---------------- 2. detect again protects corrections ---------------- */
  section('2. Detect again protects corrections');
  ({ context, page } = await newPage(browser));
  await page.setInputFiles('#fileAudio', path.join(__dirname, 'mary.wav'));
  await ready(page);
  const orig = await page.evaluate(() => SongCatcher.cur.idea.notes.map((n) => SC.midiName(n.midi)).join(' '));
  console.log('      detected: ' + orig);
  // delete note 2 (C4) with the UI
  let b = await page.evaluate(() => SongCatcher.noteBox(2));
  await page.mouse.click((b.x0 + b.x1) / 2, b.y);
  await page.click('[data-act="delete"]');
  const delSpan = await page.evaluate(() => SongCatcher.cur.idea.cleared[0]);
  // shorten note 0 (E4) by dragging its end to the left
  b = await page.evaluate(() => SongCatcher.noteBox(0));
  await page.mouse.click((b.x0 + b.x1) / 2, b.y);
  await page.mouse.move(b.x1 - 2, b.y); await page.mouse.down();
  await page.mouse.move(b.x1 - 20, b.y, { steps: 5 }); await page.mouse.move(b.x1 - 30, b.y, { steps: 5 }); await page.mouse.up();
  // and raise note 1 (D4) a half step
  b = await page.evaluate(() => SongCatcher.noteBox(1));
  await page.mouse.click((b.x0 + b.x1) / 2, b.y);
  await page.click('[data-act="up"]');
  const before = JSON.parse(await snapshot(page));
  const short = before.n[0];
  console.log(`      after corrections: ${before.n.map((n) => SC.midiName(n[2]) + (n[3] ? '*' : '')).join(' ')}  (first note now ${short[0]}-${short[1]} s, deleted ${delSpan.join('-')} s)`);
  ok(before.n.length === 6 && short[3], 'Corrections made in the editor (delete, shorten by dragging, half step up)');
  for (const sens of [0.5, 1, 0]) {
    await page.evaluate((v) => { document.querySelector('#sens').value = v; document.querySelector('#sens').dispatchEvent(new Event('change')); }, sens);
    await page.click('#btnReanalyze');
    await page.waitForFunction(() => document.querySelector('#progress').hidden);
    const after = JSON.parse(await snapshot(page));
    const edited = after.n.filter((n) => n[3]);
    const keptAll = before.n.filter((n) => n[3]).every((e) => edited.some((x) => JSON.stringify(x) === JSON.stringify(e)));
    const back = after.n.some((n) => !n[3] && Math.min(n[1], delSpan[1]) - Math.max(n[0], delSpan[0]) > 0);
    const overl = after.n.some((n) => !n[3] && edited.some((e) => Math.min(n[1], e[1]) - Math.max(n[0], e[0]) > 0));
    ok(keptAll && !back && !overl, `Detect again at sensitivity ${sens}: corrections unchanged, deleted note stays deleted, no overlaps (${after.n.map((n) => SC.midiName(n[2]) + (n[3] ? '*' : '')).join(' ')})`);
  }
  await page.click('[data-act="undo"]'); await page.click('[data-act="undo"]'); await page.click('[data-act="undo"]');
  ok(JSON.stringify(JSON.parse(await snapshot(page)).n) === JSON.stringify(before.n), 'Undo takes Detect again back to exactly the corrected notes');
  await page.evaluate(() => { document.querySelector('#sens').value = 0.5; document.querySelector('#sens').dispatchEvent(new Event('change')); });
  await page.click('#btnStartOver');
  await page.waitForFunction(() => document.querySelector('#progress').hidden);
  const so = JSON.parse(await snapshot(page));
  ok(so.n.length === 7 && !so.n.some((n) => n[3]) && so.c.length === 0, 'Start over discards corrections when asked (with confirmation)');
  await page.click('[data-act="undo"]');
  ok(JSON.stringify(JSON.parse(await snapshot(page)).n) === JSON.stringify(before.n), 'Undo brings the corrections back after Start over');
  await context.close();

  /* ---------------- 3. restore validation ---------------- */
  section('3. Restore checks the file before reporting success');
  ({ context, page } = await newPage(browser));
  await page.setInputFiles('#fileAudio', path.join(__dirname, 'mary.wav'));
  await ready(page);
  const good = await grab(page, () => page.click('#xCopy'));
  const goodData = JSON.parse(fs.readFileSync(good, 'utf8'));
  await page.click('#btnDelete');
  await page.waitForSelector('#home:not([hidden])');
  const count = () => page.evaluate(() => document.querySelectorAll('#ideaList li').length);
  const tryFile = async (name, data) => {
    const f = path.join(OUT, name); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data));
    await page.click('#goHome');
    await page.evaluate(() => (document.querySelector('#notice').hidden = true));
    await page.setInputFiles('#fileRestore', f);
    await page.waitForFunction(() => !document.querySelector('#notice').hidden);
    const t = await noticeText(page); await page.click('#notice button:last-child'); return t;
  };
  const clone = () => JSON.parse(JSON.stringify(goodData));
  let d = clone(); delete d.items[0].audio;
  let t = await tryFile('no-audio.json', d);
  ok(/Nothing was restored/.test(t) && /recording is missing/.test(t) && (await count()) === 0, 'Copy without its recording is refused: "' + t + '"');
  d = clone(); d.version = 3; // 2 is the library backup format since 0.6.0; 3 does not exist yet
  t = await tryFile('newer.json', d);
  ok(/newer version/.test(t) && (await count()) === 0, 'Unsupported (newer) file version is refused: "' + t + '"');
  d = clone(); delete d.version;
  t = await tryFile('noversion.json', d);
  ok(/does not recognise/.test(t) && (await count()) === 0, 'File with no version is refused');
  d = clone(); { const a = d.items[0].audio.data; const i = 4000; d.items[0].audio.data = a.slice(0, i) + (a[i] === 'A' ? 'B' : 'A') + a.slice(i + 1); }
  t = await tryFile('corrupt.json', d);
  ok(/damaged|no longer matches its saved fingerprint/.test(t) && (await count()) === 0, 'Recording with a changed byte is refused (check value or, since the security review, its SHA-256 fingerprint): "' + t + '"');
  d = clone(); d.items[0].audio.data = d.items[0].audio.data.slice(0, 20000); delete d.items[0].audio.crc;
  t = await tryFile('truncated.json', d);
  ok(/incomplete/.test(t) && (await count()) === 0, 'Cut-off recording is refused');
  t = await tryFile('half.json', fs.readFileSync(good, 'utf8').slice(0, 30000));
  ok(/could not be read/.test(t) && (await count()) === 0, 'Half-downloaded file is refused');
  d = clone(); d.items[0].idea.notes[0].midi = 'E4';
  t = await tryFile('badnotes.json', d);
  ok(/notes are damaged/.test(t) && (await count()) === 0, 'Damaged notes are refused');
  await page.evaluate(() => (window.__fail.audio = true));
  t = await tryFile('good-but-cannot-write.json', clone());
  await page.evaluate(() => (window.__fail = {}));
  ok(/Nothing was restored/.test(t) && /could not be saved on this device/.test(t) && !/restored with/.test(t), 'Failed write is reported only as a failure, never also as added: "' + t + '"');
  ok((await count()) === 0 && (await page.evaluate(async () => (await new Promise((r) => { const q = indexedDB.open('song-catcher'); q.onsuccess = () => { const x = q.result.transaction('ideas').objectStore('ideas').count(); x.onsuccess = () => r(x.result); }; })))) === 0, 'Nothing half-restored is left behind');
  // mixed backup: one good, one missing audio
  d = clone(); const second = JSON.parse(JSON.stringify(d.items[0])); second.idea.id = 'idea_other'; second.idea.title = 'Second idea'; delete second.audio; d.items.push(second); d.kind = 'backup';
  t = await tryFile('mixed.json', d);
  ok(/1 idea restored/.test(t) && /Not restored: “Second idea” \(its original recording is missing/.test(t) && (await count()) === 1, 'Mixed backup: counts exactly what was restored and names what was not: "' + t + '"');
  await context.close();

  /* ---------------- 4. the full demonstration ---------------- */
  section('4. Record → correct → save → reopen → export → check → restore into an empty library');
  ({ context, page } = await newPage(browser));
  await page.click('#btnRecord');
  await page.waitForTimeout(4500);
  await page.click('#btnStop');
  await ready(page);
  await page.fill('#title', 'Mary test take');
  console.log('      recorded and detected: ' + (await page.evaluate(() => SongCatcher.cur.idea.notes.map((n) => SC.midiName(n.midi)).join(' '))));
  // corrections: split the first note, raise the second piece, delete the last note, shorten note 3
  b = await page.evaluate(() => SongCatcher.noteBox(0));
  await page.mouse.click(b.x0 + (b.x1 - b.x0) * 0.6, b.y);
  await page.click('[data-act="split"]');
  b = await page.evaluate(() => SongCatcher.noteBox(1));
  await page.mouse.click((b.x0 + b.x1) / 2, b.y);
  await page.click('[data-act="octup"]');
  const last = await page.evaluate(() => SongCatcher.cur.idea.notes.length - 1);
  b = await page.evaluate((i) => SongCatcher.noteBox(i), last);
  await page.mouse.click((b.x0 + b.x1) / 2, b.y);
  await page.click('[data-act="delete"]');
  b = await page.evaluate(() => SongCatcher.noteBox(3));
  await page.mouse.click((b.x0 + b.x1) / 2, b.y);
  await page.mouse.move(b.x1 - 2, b.y); await page.mouse.down(); await page.mouse.move(b.x1 - 25, b.y, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(700);
  const corrected = await snapshot(page);
  console.log('      corrected: ' + JSON.parse(corrected).n.map((n) => SC.midiName(n[2]) + (n[3] ? '*' : '')).join(' '));
  ok((await page.textContent('#saveState')).includes('Saved'), 'Corrections autosaved on this device');
  // reopen
  await page.reload();
  await page.click('#resume button');
  await page.waitForSelector('#edit:not([hidden])');
  ok((await snapshot(page)) === corrected, 'After reopening: title and every correction intact');
  ok((await page.textContent('#exportState')).includes('No copy has been downloaded yet'), 'Status before export: "On this device only"');
  // export: the original recording and a backup
  const origWav = await grab(page, () => page.click('#xAudio'));
  const origBytes = fs.readFileSync(origWav);
  await page.click('#goHome');
  const backup = await grab(page, () => page.click('#btnBackup'));
  const st1 = await page.textContent('#ideaList');
  ok(/Download requested/.test(st1) && !/Copy checked/.test(st1), 'After the download: status says "Download requested", not saved or checked');
  // check the downloaded backup by reading it back
  await page.click('#notice button:last-child');
  await page.setInputFiles('#fileCheck', backup);
  await page.waitForFunction(() => /Checked/.test(document.querySelector('#notice').textContent));
  t = await noticeText(page);
  ok(/1 idea matches exactly/.test(t), 'Check a saved file: "' + t + '"');
  ok(/Copy checked/.test(await page.textContent('#ideaList')), 'Status becomes "Copy checked" only after the file is read back');
  // a change after the check is reported honestly
  await page.click('#resume button'); await page.waitForSelector('#edit:not([hidden])');
  await page.fill('#title', 'Mary test take 2'); await page.waitForTimeout(600);
  ok(/changed since your last copy/.test(await page.textContent('#exportState')), 'Editing afterwards shows "changed since your last copy"');
  await page.fill('#title', 'Mary test take'); await page.waitForTimeout(600);
  ok(/read back a saved file/.test(await page.textContent('#exportState')), 'Changing it back matches the checked copy again');
  await page.click('#goHome');
  await page.setInputFiles('#fileCheck', path.join(OUT, 'mixed.json'));
  await page.waitForFunction(() => /Checked \u201cmixed\.json\u201d/.test(document.querySelector('#notice').textContent));
  ok(/not in Song Catcher on this device/.test(await noticeText(page)), 'Checking an unrelated file says it is not in this library');
  ok(page.errors.length === 0, 'No script errors' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  await context.close();

  // brand-new browser profile: empty library
  ({ context, page } = await newPage(browser));
  ok((await page.evaluate(() => document.querySelectorAll('#ideaList li').length)) === 0, 'New browser profile starts with an empty library');
  await page.setInputFiles('#fileRestore', backup);
  await page.waitForFunction(() => /Restore finished/.test(document.querySelector('#notice').textContent));
  t = await noticeText(page);
  ok(/1 idea restored with its original recording, checked after saving/.test(t), 'Restore into the empty library: "' + t + '"');
  await page.waitForSelector('#edit:not([hidden])');
  ok((await snapshot(page)) === corrected, 'Restored title and every correction match exactly');
  const restoredWav = await grab(page, () => page.click('#xAudio'));
  const rBytes = fs.readFileSync(restoredWav);
  ok(Buffer.compare(rBytes, origBytes) === 0, `Restored original audio is byte-for-byte identical (${rBytes.length} bytes, check value ${SC.crc32(rBytes).toString(16)})`);
  const playable = await page.evaluate(() => new Promise((r) => { const a = SongCatcher.cur.audioEl; if (a.readyState >= 1) r(a.duration); else a.onloadedmetadata = () => r(a.duration); setTimeout(() => r(-1), 4000); }));
  ok(playable > 4, `Restored recording plays (${playable.toFixed(2)} s)`);
  ok(/read back a saved file/.test(await page.textContent('#exportState')), 'Restored idea is marked as matching the checked file it came from');
  await page.click('#btnReanalyze');
  await page.waitForFunction(() => document.querySelector('#progress').hidden);
  ok(JSON.stringify(JSON.parse(await snapshot(page)).n.filter((n) => n[3])) === JSON.stringify(JSON.parse(corrected).n.filter((n) => n[3])), 'Detect again after restoring still protects every correction');
  ok(page.errors.length === 0, 'No script errors' + (page.errors.length ? ': ' + page.errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
