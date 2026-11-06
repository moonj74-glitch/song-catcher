// Release regressions: fictional catalog, source retention, and complete song backups.
const { chromium } = require('./pw');
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const ROOT = path.resolve(__dirname, '../song-catcher');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-v8');
fs.mkdirSync(OUT, { recursive: true });
const server = http.createServer((q, r) => {
  const f = path.resolve(ROOT, '.' + (q.url === '/' ? '/index.html' : q.url.split('?')[0]));
  if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  const type = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
  r.setHeader('Content-Type', type[path.extname(f)] || 'application/octet-stream'); fs.createReadStream(f).pipe(r);
});
let fails = 0;
const ok = (v, m) => { console.log((v ? 'PASS  ' : 'FAIL  ') + m); if (!v) fails++; };
let browser;
async function page() {
  const context = await browser.newContext({ acceptDownloads: true });
  const p = await context.newPage(); p.errors = [];
  p.on('pageerror', e => p.errors.push(e.message));
  p.on('dialog', d => d.accept());
  await p.goto('http://localhost:8773/');
  await p.waitForFunction(() => window.SCCore && SCCore.db && SCCore.view === 'home');
  return p;
}
async function seed(p) {
  await p.evaluate(async () => {
    const C = SCCore, L = SongLib, bytes = new Uint8Array(64); bytes.fill(42);
    const idea = C.newIdea({ id: 'idea_fixture', title: 'Fictional melody', notes: [], audioCrc: SC.crc32(bytes), audioSize: bytes.length, audioMime: 'audio/wav', duration: 1 });
    const buf = new TextEncoder().encode('Fictional chart attachment').buffer;
    const song = L.newSong({ id: 'song_fixture', title: 'Fictional release song', draft: '[G]Test words', recordingIds: [idea.id], attachmentIds: ['file_fixture'] });
    await C.store.put('ideas', idea);
    await C.store.put('audio', { buf: bytes.buffer, mime: 'audio/wav', name: 'fictional.wav' }, idea.id);
    await C.store.put('files', { id: 'file_fixture', name: 'fictional.txt', mime: 'text/plain', buf, size: buf.byteLength, crc: SC.crc32(new Uint8Array(buf)) });
    await C.store.put('songs', song);
    await C.store.put('setlists', L.newSetlist({ id: 'set_fixture', name: 'Fictional show', items: [L.newSetItem(song.id)] }));
  });
}
async function backup(p, name) {
  const event = p.waitForEvent('download'); await p.evaluate(() => SCCore.exportBackup());
  const d = await event, file = path.join(OUT, name); await d.saveAs(file);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
async function clearMark(p) { await p.evaluate(async () => { const s = await SCCore.store.get('songs', 'song_fixture'); s.verifiedAt = 0; s.verifiedKey = ''; await SCCore.store.put('songs', s); }); }
async function checked(p) { return p.evaluate(async () => !!(await SCCore.store.get('songs', 'song_fixture')).verifiedAt); }
async function check(p, b) { await p.evaluate(b => SCCore.checkFile(new File([JSON.stringify(b)], 'check.json', { type: 'application/json' })), b); }
async function restore(p, b) { await p.evaluate(b => SCCore.restoreFile(new File([JSON.stringify(b)], 'restore.json', { type: 'application/json' })), b); }

(async () => {
  await new Promise(r => server.listen(8773, '127.0.0.1', r));
  browser = await chromium.launch();
  const p = await page();
  await p.evaluate(() => SCCore.navigate('songs'));
  const csv = 'Title,Author,Key\n' + Array.from({ length: 307 }, (_, i) => `Fictional catalog song ${i + 1},Example Writer,G`).join('\n');
  await p.setInputFiles('#fileSongList', { name: 'fictional-307.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await p.waitForSelector('#importGo');
  for (let i = 0; i < 10 && !(await p.locator('select[data-row="308"]').count()); i++) {
    const next = p.locator('#importNext'); if (!(await next.count()) || await next.isDisabled()) break; await next.click();
  }
  ok(await p.locator('select[data-row="308"]').count() === 1, 'All 307 catalog rows can be reviewed and controlled');
  await p.evaluate(() => { const orig = SCCore.store.put; SCCore.store.put = (s, ...a) => s === 'files' ? Promise.reject(new DOMException('Fixture full storage', 'QuotaExceededError')) : orig(s, ...a); });
  await p.click('#importGo');
  await p.waitForFunction(() => /imported|could not|cannot/i.test(document.querySelector('#notice').textContent));
  ok(await p.evaluate(async () => (await SCCore.store.all('songs')).length === 0), 'A failed original-file save imports no songs or dangling source links');
  ok(await p.locator('#importPanel').isVisible(), 'A failed import keeps the preview available for retry');
  await p.context().close();

  const q = await page(); await seed(q); const full = await backup(q, 'complete.json');
  await check(q, full); ok(await checked(q), 'A complete song copy verifies its record, recording and attachment');
  await clearMark(q); const missingFile = structuredClone(full); missingFile.files = [];
  await check(q, missingFile); ok(!(await checked(q)), 'A copy omitting a linked attachment cannot mark the song checked');
  await clearMark(q); const missingAudio = structuredClone(full); missingAudio.items = [];
  await check(q, missingAudio); ok(!(await checked(q)), 'A copy omitting a linked recording cannot mark the song checked');
  await clearMark(q); const sharing = structuredClone(full); sharing.privateOmitted = true;
  await check(q, sharing); ok(!(await checked(q)), 'A sharing copy never earns a full-copy mark, even with empty private notes');
  await clearMark(q);
  await q.evaluate(async () => { const f = await SCCore.store.get('files', 'file_fixture'); new Uint8Array(f.buf)[0] ^= 1; await SCCore.store.put('files', f); });
  await check(q, full); ok(!(await checked(q)), 'Damaged local attachment bytes prevent a full-song check');
  const badFile = await backup(q, 'damaged-attachment.json');
  const r = await page(); await restore(r, badFile);
  ok(await r.evaluate(async () => !(await SCCore.store.get('files', 'file_fixture'))), 'Exporting damaged attachment bytes does not give them a fresh valid checksum');
  ok(!(await checked(r)), 'A song restored without its damaged attachment is not marked complete');
  await r.context().close();
  await q.evaluate(async () => { const a = await SCCore.store.get('audio', 'idea_fixture'); new Uint8Array(a.buf)[0] ^= 1; await SCCore.store.put('audio', a, 'idea_fixture'); });
  const badAudio = await backup(q, 'damaged-audio.json');
  const s = await page(); await restore(s, badAudio);
  ok(await s.evaluate(async () => !(await SCCore.store.get('ideas', 'idea_fixture'))), 'Exporting damaged recording bytes does not certify them as an intact original');
  ok(!(await checked(s)), 'A partial recovery retains lyrics without claiming a complete song copy');
  ok(/incomplete|linked.*(missing|damaged|not)|not.*(complete|checked)/i.test(await s.textContent('#notice')), 'Partial recovery explicitly reports incomplete linked material');
  await s.context().close();
  const t = await page(); await restore(t, full); await check(t, full);
  ok(await checked(t), 'An intact backup still restores and verifies into an empty library');
  ok(q.errors.length === 0 && t.errors.length === 0, 'No script errors in the complete and damaged-backup workflows');
  // A failed read-back must undo only the attempted write, keeping existing data.
  for (const storeName of ['files', 'songs', 'setlists']) {
    const u = await page();
    await u.evaluate(name => {
      const S = SCCore.store, get = S.get, put = S.put; let pending = false;
      S.put = async (s, ...a) => { const result = await put(s, ...a); if (s === name) pending = true; return result; };
      S.get = (s, ...a) => { if (s === name && pending) { pending = false; return Promise.resolve(undefined); } return get(s, ...a); };
    }, storeName);
    await restore(u, full);
    const id = { files: 'file_fixture', songs: 'song_fixture', setlists: 'set_fixture' }[storeName];
    ok(await u.evaluate(async ({ name, id }) => !(await SCCore.store.get(name, id)), { name: storeName, id }), 'Failed ' + storeName + ' read-back rolls back the new record');
    await u.context().close();
  }
  const u = await page(); await seed(u);
  await u.evaluate(async () => {
    const S = SCCore.store, f = await S.get('files', 'file_fixture');
    new Uint8Array(f.buf)[0] = 99; await S.put('files', f);
    const get = S.get, put = S.put; let failed = false, pending = false;
    S.put = async (s, ...a) => { const result = await put(s, ...a); if (s === 'files' && !failed) pending = true; return result; };
    S.get = (s, ...a) => { if (s === 'files' && pending) { pending = false; failed = true; return Promise.resolve(undefined); } return get(s, ...a); };
  });
  await restore(u, full);
  ok(await u.evaluate(async () => new Uint8Array((await SCCore.store.get('files', 'file_fixture')).buf)[0] === 99), 'A failed attachment repair puts the previous bytes back');
  ok(/could not|failed|not restored/i.test(await u.textContent('#notice')), 'A failed repair is reported as a failure, not a successful repair');
  await u.context().close();
  await q.context().close(); await t.context().close();
  // Navigation while detection is still running must not touch a departed editor.
  const v = await page();
  await v.evaluate(bytes => {
    const analyze = SC.analyze;
    SC.analyze = async (...args) => { await new Promise(resolve => { window.releaseAnalysis = resolve; }); return analyze(...args); };
    window.pendingImport = SCCore.importAudio(new File([new Uint8Array(bytes)], 'fictional-melody.wav', { type: 'audio/wav' })).then(() => '', e => e.message);
  }, Array.from(fs.readFileSync(path.join(__dirname, 'mary.wav'))));
  await v.waitForFunction(() => typeof window.releaseAnalysis === 'function');
  await v.evaluate(() => SCCore.navigate('capture'));
  const analysisError = await v.evaluate(async () => { window.releaseAnalysis(); return await window.pendingImport; });
  ok(!analysisError, 'Leaving during detection does not access or overwrite a departed editor');
  ok(await v.evaluate(async () => SCCore.view === 'home' && (await SCCore.store.all('audio')).length === 1), 'Leaving during detection keeps the original recording saved');
  await v.context().close();
  await browser.close(); server.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(async e => { console.error(e); if (browser) await browser.close(); server.close(); process.exit(2); });
