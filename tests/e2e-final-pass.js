// Song Catcher final pass: the defects found by the final review, each checked in a real browser
// (named for what it checks, so it cannot collide with another copy's numbered tests).
// Runs its own small server on port 8774.
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const SC = require('../song-catcher/detect.js');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-final');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher')); // SC_ROOT: another copy's app folder, to compare
const PORT = 8774, URL = `http://localhost:${PORT}/`;
const MARY = path.join(__dirname, 'mary.wav');
const ICON = path.join(ROOT, 'icon-192.png');
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };
const section = (t) => console.log('\n== ' + t);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(r);
});
const INIT = () => {
  window.__osc = 0;
  const co = AudioContext.prototype.createOscillator;
  AudioContext.prototype.createOscillator = function () { window.__osc++; return co.call(this); };
  window.__streams = [];
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => { await new Promise((r) => setTimeout(r, 300)); const s = await gum(c); window.__streams.push(s); return s; }; // a slow permission prompt
};
async function openApp(browser, init) {
  const context = await browser.newContext({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 1200, height: 900 } });
  await context.addInitScript(INIT);
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(URL);
  await page.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  return { context, page };
}
const noticeText = async (p) => (await p.textContent('#notice')).replace(/OK$/, '').trim();
async function waitNotice(p, re, ms) { await p.waitForFunction((s) => new RegExp(s).test(document.querySelector('#notice').textContent), re.source, { timeout: ms || 15000 }); return noticeText(p); }
const ready = (p, ms) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: ms || 20000 });
const tab = async (p, t) => { await p.click(`#nav [data-tab="${t}"]`); await p.waitForFunction((t) => SCCore.view === ({ capture: 'home' }[t] || t), t); };
const songSaved = (p) => p.waitForFunction(() => document.querySelector('#wSave').textContent.startsWith('✓'), null, { timeout: 5000 });
const songs = (p) => p.evaluate(async () => (await SCCore.store.all('songs')).map((s) => ({ title: s.title, recs: s.recordingIds.length, perf: s.history.filter((h) => h.kind === 'performance').length, vk: s.verifiedKey, atts: s.attachmentIds })));
async function modalPick(p, titleRe, sel) {
  await p.waitForFunction((s) => { const d = document.querySelector('#modal'); return d.open && new RegExp(s).test(document.querySelector('#mdTitle').textContent); }, titleRe.source, { timeout: 8000 });
  await p.click('#mdButtons ' + sel);
  await p.waitForTimeout(80);
}
async function grab(p, click, name) {
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), click()]);
  const file = path.join(OUT, name || d.suggestedFilename());
  await d.saveAs(file);
  return file;
}
async function newSongWith(p, title, draft) {
  await tab(p, 'songs');
  await p.click('#newSong');
  await p.waitForFunction(() => SCCore.view === 'write');
  await p.fill('#wTitle', title);
  if (draft) await p.fill('#wDraft', draft);
  await songSaved(p);
}
const errorsOk = (p, where) => ok(p.errors.length === 0, `No script errors (${where})` + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'],
  });

  /* ------------------------------------------------------------ */
  section('1. Write never puts an older copy of a song over newer data');
  let { context, page: p } = await openApp(browser);
  await newSongWith(p, 'Open Song (test)', '[G]Words');
  await p.click('#wSaveVersion');
  await modalPick(p, /Save as a version/, 'button[data-value="true"]');
  await modalPick(p, /Use it for performance/, 'button[data-value="true"]');
  await songSaved(p);
  // a recording added to it from Capture while it stays open in Write
  await tab(p, 'capture');
  await p.setInputFiles('#fileAudio', MARY);
  await ready(p);
  await p.click('#ideaSong button:has-text("Add to a song")');
  await p.waitForSelector('#mdBody .pick-item');
  await p.click('#mdBody .pick-item:has-text("Open Song")');
  await p.waitForSelector('#ideaSong button.link');
  await tab(p, 'songs');
  ok((await songs(p))[0].recs === 1, 'A recording added from Capture stays linked after moving between screens (it used to vanish)');
  // a show logged while it is open in Write
  await tab(p, 'perform');
  await p.click('#newSetlist');
  await p.fill('#sAddSearch', 'Open Song');
  await p.click('#sAddResults button:has-text("Open Song")');
  await p.click('#sStart');
  await modalPick(p, /Prepare the show first/, 'button[data-value="true"]');
  await p.waitForFunction(() => SCCore.view === 'stage');
  await p.click('#stExit');
  await modalPick(p, /Leave the performance/, 'button[data-value="log"]');
  await p.waitForFunction(() => SCCore.view === 'perform');
  await tab(p, 'songs'); await tab(p, 'capture');
  ok((await songs(p))[0].perf === 1, 'A logged show stays in the history after moving between screens (it used to vanish)');
  // a checked backup
  const bk = await grab(p, () => p.click('#btnBackup'), 'final-backup.json');
  await p.setInputFiles('#fileCheck', bk);
  await waitNotice(p, /Checked/);
  await tab(p, 'songs');
  await p.waitForFunction(() => [...document.querySelectorAll('#songList .badge')].map((x) => x.textContent).join() === 'Copy checked', null, { timeout: 3000 }).catch(() => {});
  ok((await p.$$eval('#songList .badge', (a) => a.map((x) => x.textContent))).join() === 'Copy checked', 'A "Copy checked" mark stays after moving between screens (it used to be wiped)');
  await tab(p, 'write');
  ok(/read back a saved file/.test(await p.textContent('#wStatus')) && (await songs(p))[0].perf === 1, 'Opening the song again in Write shows the newer data, not the old copy');
  errorsOk(p, 'older copy');

  /* ------------------------------------------------------------ */
  section('2. Dialogs: Enter means the main button');
  await p.fill('#wDraft', '[G]Words, second take');
  await p.click('#wSaveVersion');
  await p.waitForFunction(() => document.querySelector('#modal').open);
  await p.fill('#mdBody input', 'Named with Enter');
  await p.press('#mdBody input', 'Enter');
  await songSaved(p);
  ok(/Named with Enter/.test(await p.textContent('#wVersions')), 'Typing a version name and pressing Enter (iPhone "return") saves the version (it used to close the dialog and save nothing)');
  errorsOk(p, 'Enter');
  await context.close();
  ({ context, page: p } = await openApp(browser, () => { delete HTMLDialogElement.prototype.showModal; }));
  await newSongWith(p, 'Old Safari (test)', '[G]Words');
  await p.click('#wSaveVersion');
  await p.waitForSelector('#modal.no-native[open]');
  const box = await p.$eval('#modal', (d) => { const r = d.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight }; });
  await p.click('#mdButtons button[data-value="true"]');
  await p.waitForTimeout(100);
  await p.click('#mdButtons button[data-value="true"]');
  await p.waitForTimeout(150);
  ok(box.top >= 0 && box.bottom <= box.h && await p.isHidden('#modal') && /Version 1/.test(await p.textContent('#wVersions')), 'Without <dialog> support (Safari before 15.4) a dialog appears on screen and closes when answered');
  errorsOk(p, 'old dialog');
  await context.close();

  /* ------------------------------------------------------------ */
  section('3. Stop: a recording is busy until it is completely saved');
  ({ context, page: p } = await openApp(browser));
  await p.evaluate(() => SCCore.onRecorded.push(() => new Promise((r) => setTimeout(r, 1500)))); // a slow save
  await p.click('#btnRecord');
  await p.waitForFunction(() => SongCatcher.rec.active);
  await p.waitForTimeout(1500);
  await p.click('#btnStop');
  await p.waitForTimeout(100);
  const during = await p.evaluate(() => ({ text: document.querySelector('#btnStop').textContent, disabled: document.querySelector('#btnStop').disabled, stopping: SongCatcher.rec.stopping }));
  await p.click('#nav [data-tab="songs"]', { force: true });
  await p.waitForTimeout(100);
  const view = await p.evaluate(() => SCCore.view), msg = await noticeText(p);
  await p.evaluate(() => document.querySelector('#btnRecord').click()); // even a stray tap on Record does nothing
  await ready(p);
  const ideas = await p.evaluate(async () => (await SCCore.store.all('ideas')).length);
  ok(during.stopping && during.disabled && during.text === 'Saving…', 'While a stopped recording is being saved, its button says "Saving…" and cannot be tapped again');
  ok(view === 'rec' && /being saved/.test(msg), 'Other screens wait until the recording is saved: "' + msg + '"');
  ok(ideas === 1 && await p.evaluate(() => !SongCatcher.rec.active && !SongCatcher.rec.stopping), 'Exactly one idea results, and no second recording was started during the save');
  errorsOk(p, 'stop');

  /* ------------------------------------------------------------ */
  section('4. Metronome and tuner: a second Start never leaves one running');
  await tab(p, 'tuner');
  await p.fill('#mBpm', '200');
  await p.click('#mStart'); await p.click('#mStart');
  await p.waitForTimeout(400);
  await p.click('#mStop');
  const o1 = await p.evaluate(() => window.__osc);
  await p.waitForTimeout(800);
  ok(await p.evaluate(() => window.__osc) === o1, 'Start pressed twice, then Stop: the clicks really stop (a second Start used to leave one running)');
  const s0 = await p.evaluate(() => window.__streams.length); // (the recording above used one)
  await p.evaluate(() => { document.querySelector('#tStart').click(); document.querySelector('#tStart').click(); }); // two quick taps while the microphone is being opened
  await p.waitForFunction(() => SCPerform.tuner.on);
  await p.waitForTimeout(400);
  const opened = (await p.evaluate(() => window.__streams.length)) - s0;
  await p.click('#tStop');
  ok(opened === 1 && await p.evaluate(() => window.__streams.every((s) => s.getTracks().every((t) => t.readyState === 'ended'))), `Two quick taps on the tuner's Start open the microphone once, and Stop lets go of it (${opened} opened)`);
  errorsOk(p, 'sound');

  /* ------------------------------------------------------------ */
  section('5. Setlists and the stage');
  for (const t of ['Alpha', 'Bravo', 'Charlie', 'Xtra', 'Yonder']) await newSongWith(p, t + ' (test)', '[C]' + t + ' words');
  await tab(p, 'perform');
  await p.click('#newSetlist');
  await p.waitForFunction(() => document.querySelectorAll('#setlistList button').length === 1);
  await p.fill('#sName', 'Set One');
  for (const t of ['Alpha', 'Bravo', 'Charlie']) { await p.fill('#sAddSearch', t); await p.click(`#sAddResults button:has-text("${t}")`); }
  await p.waitForFunction(() => document.querySelectorAll('#sItems li').length === 3);
  await p.click('#newSetlist');
  await p.waitForFunction(() => document.querySelectorAll('#setlistList button').length === 2 && document.querySelector('#sName').value !== 'Set One');
  await p.fill('#sName', 'Set Two');
  await p.click('#setlistList button:has-text("Set One")');
  await p.waitForFunction(() => document.querySelector('#sName').value === 'Set One');
  await p.fill('#sItems li:first-child input[aria-label="Introduction seconds"]', '30');
  await p.click('#setlistList button:has-text("Set Two")'); // the change commits as the field loses focus
  await p.waitForFunction(() => document.querySelector('#sName').value === 'Set Two');
  await p.waitForTimeout(500);
  const one = await p.evaluate(async () => (await SCCore.store.all('setlists')).find((l) => l.name === 'Set One'));
  ok(one.items[0].introSec === 30, 'An edit made just before opening another setlist is kept (it used to be saved into the other setlist)');
  await p.click('#setlistList button:has-text("Set One")');
  await p.waitForFunction(() => document.querySelector('#sName').value === 'Set One');
  const before = await p.$$eval('#sItems li strong', (a) => a.map((x) => x.textContent));
  await p.dblclick('#sItems li:first-child button:has-text("Remove")');
  await p.waitForTimeout(400);
  const after = await p.$$eval('#sItems li strong', (a) => a.map((x) => x.textContent));
  ok(after.length === before.length - 1 && after[0] === before[1], 'A double tap on Remove removes one song, not also the next one');
  await p.fill('#sAddSearch', 'Alpha'); await p.click('#sAddResults button:has-text("Alpha")');
  await p.waitForFunction(() => document.querySelectorAll('#sItems li').length === 3);
  // order is now Bravo, Charlie, Alpha
  await p.click('#sStart');
  await modalPick(p, /Prepare the show first/, 'button[data-value="true"]');
  await p.waitForFunction(() => SCCore.view === 'stage');
  const find = async (q, t) => { await p.click('#stFind'); await p.fill('#stFindInput', q); await p.click(`#stFindResults button:has-text("${t}")`); await p.waitForFunction((t) => document.querySelector('#stSong').textContent.startsWith(t), t); };
  await p.click('#stNext'); await p.click('#stNext');
  await p.waitForFunction(() => /^3 \//.test(document.querySelector('#stPos').textContent));
  await find('xtra', 'Xtra'); // added after song 3
  await p.click('#stFind'); await p.fill('#stFindInput', 'bravo'); await p.click('#stFindResults button:has-text("Bravo")');
  await find('yonder', 'Yonder'); // added after song 1
  const live = await p.evaluate(() => ({ titles: SCPerform.perf.items.map((x) => x.title.split(' ')[0]), at: SCPerform.perf.index }));
  await p.click('#stNext'); await p.click('#stNext'); await p.click('#stNext'); // to Xtra
  await p.waitForFunction(() => document.querySelector('#stSong').textContent.startsWith('Xtra'));
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'stage', null, { timeout: 15000 });
  await p.waitForFunction(() => document.querySelector('#stSong').textContent.trim() !== '', null, { timeout: 5000 }).catch(() => {}); // the song is drawn just after the stage opens
  const back = await p.evaluate(() => ({ titles: SCPerform.perf.items.map((x) => x.title.split(' ')[0]), song: document.querySelector('#stSong').textContent }));
  ok(JSON.stringify(back.titles) === JSON.stringify(live.titles) && /^Xtra/.test(back.song), `After reopening, songs added with Find are back in their places and the stage is on the same song (${back.titles.join(', ')}; on ${back.song})`);
  // three page-turner presses in a row, the screen locking and coming back, then reopening at once
  await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft');
  await p.evaluate(() => {
    const flip = (v) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); };
    flip('hidden'); flip('visible');
  });
  await p.waitForTimeout(300);
  const seen = () => p.evaluate(() => ({ song: document.querySelector('#stSong').textContent, pos: document.querySelector('#stPos').textContent }));
  const locked = await seen();
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'stage' && document.querySelector('#stSong').textContent, null, { timeout: 15000 });
  const again = await seen();
  ok(await p.$eval('#stProgress', (x) => !x.hidden && parseFloat(x.querySelector('span').style.width) === 40), 'The bar along the top of the stage shows how far through the set the show is (2 of 5)');
  ok(/^Yonder/.test(locked.song) && locked.pos === '2 / 5' && again.song === locked.song && again.pos === locked.pos, `Quick presses, a locked and unlocked screen, then reopening straight away: still on the same song (${locked.pos} ${locked.song.split(' ')[0]} → ${again.pos} ${again.song.split(' ')[0]})`);
  await p.keyboard.press('ArrowLeft');
  await p.click('#stExit');
  await p.waitForFunction(() => document.querySelector('#modal').open);
  const pos1 = await p.textContent('#stPos');
  await p.keyboard.press('ArrowRight');
  await p.waitForTimeout(200);
  ok(await p.textContent('#stPos') === pos1, 'A page-turner press while the "Leave?" dialog is open does not move to another song');
  await p.click('#mdButtons button[data-value="leave"]');
  await p.waitForFunction(() => SCCore.view === 'perform');
  errorsOk(p, 'setlists');
  await context.close();

  /* ------------------------------------------------------------ */
  section('6. Attachments a prepared show or another song still uses are kept');
  ({ context, page: p } = await openApp(browser));
  await newSongWith(p, 'Picture Song (test)', '[G]Words');
  await p.setInputFiles('#wFile', ICON);
  await p.waitForSelector('#wFiles li[data-file]');
  await p.click('#wFiles button:has-text("Show when performing")');
  await songSaved(p);
  await tab(p, 'perform');
  await p.click('#newSetlist');
  await p.fill('#sAddSearch', 'Picture'); await p.click('#sAddResults button:has-text("Picture")');
  await p.click('#sPrepare'); await p.waitForSelector('#sChecks li');
  await tab(p, 'songs'); await p.click('#songList button[data-song]'); await p.waitForFunction(() => SCCore.view === 'write');
  await p.click('#wDelete');
  await modalPick(p, /Delete this song/, 'button[data-value="true"]');
  await p.waitForFunction(() => SCCore.view === 'songs');
  await tab(p, 'perform');
  await p.click('#setlistList button[data-set]');
  await p.click('#sStart');
  await p.waitForFunction(() => SCCore.view === 'stage');
  ok(await p.$eval('#stChart img.stage-image', (i) => i.complete && i.naturalWidth === 192), 'After the song is deleted, the prepared show still shows its picture (it used to be deleted with the song)');
  await p.click('#stExit'); await modalPick(p, /Leave the performance/, 'button[data-value="leave"]');
  await p.waitForFunction(() => SCCore.view === 'perform');
  await p.click('#sDelete'); await modalPick(p, /Delete setlist/, 'button[data-value="true"]');
  await p.waitForTimeout(300);
  ok((await p.evaluate(async () => (await SCCore.store.keys('files')).length)) === 0, 'Once no show and no song uses it, the kept picture is removed');
  // a "restored copy" shares its attachment with the song it copies
  await newSongWith(p, 'Shared File (test)', '[G]Words');
  await p.setInputFiles('#wFile', ICON);
  await p.waitForSelector('#wFiles li[data-file]');
  await songSaved(p);
  await tab(p, 'capture');
  const bk2 = await grab(p, () => p.click('#btnBackup'), 'final-backup-2.json');
  await tab(p, 'write');
  await p.fill('#wTitle', 'Shared File (renamed)');
  await songSaved(p);
  await tab(p, 'capture');
  await p.setInputFiles('#fileRestore', bk2);
  await waitNotice(p, /Restore finished/);
  await p.setInputFiles('#fileRestore', bk2);
  let t = await waitNotice(p, /Nothing new to restore/);
  ok((await songs(p)).length === 2 && /already here and identical/.test(t), 'Restoring the same backup again does not add another "restored copy"');
  await p.click('#songList button[data-song]:has-text("(restored copy)")');
  await p.waitForFunction(() => SCCore.view === 'write');
  await p.click('#wDelete');
  await modalPick(p, /Delete this song/, 'button[data-value="true"]');
  await p.waitForFunction(() => SCCore.view === 'songs');
  const left = await p.evaluate(async () => { const s = (await SCCore.store.all('songs'))[0]; const f = await SCCore.store.get('files', s.attachmentIds[0]); return { title: s.title, file: !!(f && f.buf) }; });
  ok(left.title === 'Shared File (renamed)' && left.file, 'Deleting the restored copy leaves the original song its attachment (it used to delete it)');
  errorsOk(p, 'attachments');

  /* ------------------------------------------------------------ */
  section('7. Note editor and playback');
  await tab(p, 'capture');
  await p.setInputFiles('#fileAudio', MARY);
  await ready(p);
  const n0 = await p.evaluate(() => SongCatcher.cur.idea.notes.length);
  await p.click('#btnAdd');
  const b = await p.evaluate(() => { document.querySelector('.roll-wrap').scrollIntoView({ block: 'center' }); const i = 1; const bx = SongCatcher.noteBox(i); return { x: (bx.x0 + bx.x1) / 2, y: bx.y - SongCatcher.rowHeight * 3 }; });
  await p.mouse.click(b.x, b.y);
  await p.waitForTimeout(200);
  ok(await p.evaluate(() => SongCatcher.cur.idea.notes.length) === n0 && /already playing there/.test(await noticeText(p)), 'Adding a note where another note is playing is refused, so notes never overlap');
  await p.evaluate(() => { SongCatcher.startPlayback('orig'); SongCatcher.startPlayback('both'); });
  await p.waitForTimeout(600);
  ok(!/could not play/.test(await noticeText(p)) && await p.evaluate(() => !document.querySelector('#notice').textContent.includes('AbortError')), 'Switching play buttons quickly gives no false "could not play" message');
  await p.evaluate(() => SongCatcher.stopPlayback());
  // A whistled G#7 in a melody that starts at C4: kept; no one Guitar plays setting places both ends
  // (G#7 needs two octaves lower, C4 then falls below E2), and the tab and the control say so
  await p.evaluate(() => { SongCatcher.cur.idea.notes[0].midi = 104; });
  await p.selectOption('#octave', '0'); // as sung: the rest of this melody fits, only the G#7 does not
  const tabNote = await p.textContent('#tabNote'), octaveWhy = await p.textContent('#octaveWhy');
  const kept = await p.evaluate(() => ({ midi: SongCatcher.cur.idea.notes[0].midi, mode: SongCatcher.cur.idea.octaveMode }));
  ok(/G#7\) is shown as \?/.test(tabNote) && /kept exactly as found/.test(tabNote) && /No one setting places every note/.test(tabNote) && /At “2 octaves lower”, the highest setting that places G#7, C4 would be C2, below E2/.test(octaveWhy) && kept.midi === 104 && kept.mode === '0',
    'A note the guitar cannot reach in this melody is named on the tab, the range conflict is spelled out beside the control, its pitch is kept and the octave setting stays the one chosen: "' + tabNote.slice(0, 160) + '…"');
  errorsOk(p, 'editor');
  await context.close();

  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
