// Browser checks in real Chromium (Playwright): import a synthetic recording, read the tab, export, back up, delete, restore.
// Synthetic audio only. Not Safari, not a phone, and no microphone: it does not test live recording.
const assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path');
const SC = require('../song-catcher/detect.js');
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.error('Playwright is not installed: run npm install first.'); process.exit(2); }
const root = path.join(__dirname, '../song-catcher');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => { const f = path.join(root, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, d) => { if (e || !f.startsWith(root)) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); r.end(d); } }); });
const sr = 16000, hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
function wavOf(midis, humHz) {
  const x = new Float32Array(sr * (midis.length * 0.6 + 0.6)); let t0 = 0.2;
  for (const m of midis) { const len = 0.4 * sr; for (let i = 0; i < len; i++) { const t = i / sr; x[Math.floor(t0 * sr) + i] += 0.3 * Math.min(1, i / 300, (len - i) / 300) * (Math.sin(2 * Math.PI * hz(m) * t) + 0.5 * Math.sin(4 * Math.PI * hz(m) * t)); } t0 += 0.6; }
  if (humHz) for (let i = 0; i < x.length; i++) x[i] += 0.03 * Math.sin(2 * Math.PI * humHz * i / sr);
  const i16 = new Int16Array(x.length); for (let i = 0; i < x.length; i++) i16[i] = Math.max(-1, Math.min(1, x[i])) * 32767;
  return Buffer.from(SC.encodeWav(i16, sr));
}
let count = 0; const check = (n, ok, extra) => { assert.ok(ok, n + (extra ? ' :: ' + extra : '')); count++; console.log('PASS  ' + n); };
(async () => {
  await new Promise((ok) => srv.listen(0, ok)); const port = srv.address().port, url = 'http://localhost:' + port + '/';
  const browser = await chromium.launch(), ctx = await browser.newContext({ acceptDownloads: true }), page = await ctx.newPage(), errs = [];
  page.on('pageerror', (e) => errs.push(String(e))); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  const female = [72, 74, 76, 79, 81, 79, 76, 74, 72];
  try {
    await page.goto(url); await page.waitForTimeout(500);
    // a recording with mains hum: the case that used to fill the tab with ?
    await page.setInputFiles('#fileAudio', { name: 'hum-test.wav', mimeType: 'audio/wav', buffer: wavOf(female, 60) });
    await page.waitForFunction(() => /Notes: /.test(document.querySelector('#noteText').textContent), null, { timeout: 30000 });
    const noteText = await page.textContent('#noteText'), tabNote = await page.textContent('#tabNote');
    check('The recording with 60 Hz hum is read as exactly the nine sung notes', noteText.trim() === 'Notes: C5 D5 E5 G5 A5 G5 E5 D5 C5', noteText);
    check('No note on the tab shows a bare ?', (await page.locator('#tab text', { hasText: '?' }).count()) === 0);
    check('The automatic octave setting is the one that fits the sung melody (an octave lower)', /1 octave lower/.test(tabNote), tabNote);
    check('Every note has a fret number on the tab', (await page.locator('#tab text[font-weight="700"]').count()) === 9);
    // export: text tab and MIDI download
    const dl = async (sel) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), page.click(sel)]); return { name: d.suggestedFilename(), data: fs.readFileSync(await d.path()) }; };
    const tab = await dl('#xTab'), midi = await dl('#xMidi');
    check('The exported text tab has six string rows and no ?', /e\|/.test(tab.data.toString()) && !/\?/.test(tab.data.toString()), tab.name);
    check('The exported MIDI file is a valid MIDI header', midi.data.slice(0, 4).toString() === 'MThd');
    // 100 and 120 Hz hum sits inside the guitar's range, so only the hum filter can remove it
    for (const hum of [100, 120]) {
      await page.goto(url + '#'); await page.waitForTimeout(300);
      await page.setInputFiles('#fileAudio', { name: 'hum' + hum + '.wav', mimeType: 'audio/wav', buffer: wavOf(female, hum) });
      await page.waitForFunction(() => /Notes: /.test(document.querySelector('#noteText').textContent), null, { timeout: 30000 });
      await page.waitForTimeout(800);
      const nt = await page.textContent('#noteText'), tn = await page.textContent('#tabNote');
      check('The recording with ' + hum + ' Hz hum is read as exactly the nine sung notes and an octave lower', nt.trim() === 'Notes: C5 D5 E5 G5 A5 G5 E5 D5 C5' && /1 octave lower/.test(tn), nt + ' | ' + tn);
    }
    // a melody wider than the guitar: marked octave-away positions with an explanation, not ?
    await page.goto(url + '#'); await page.waitForTimeout(300);
    await page.setInputFiles('#fileAudio', { name: 'wide.wav', mimeType: 'audio/wav', buffer: wavOf([43, 55, 67, 79, 91], 0) });
    await page.waitForFunction(() => /Notes: .*G7/.test(document.querySelector('#noteText').textContent) || /Notes: /.test(document.querySelector('#noteText').textContent), null, { timeout: 30000 });
    await page.waitForTimeout(800);
    const wideNote = await page.textContent('#tabNote');
    check('A melody wider than the guitar explains itself and marks the moved notes', /marked ↑ or ↓/.test(wideNote) && /wider than the guitar|octave setting/.test(wideNote), wideNote);
    check('Moved notes carry an arrow on the tab; none show ?', (await page.locator('#tab text', { hasText: /[↑↓]/ }).count()) >= 1 && (await page.locator('#tab text', { hasText: '?' }).count()) === 0);
    // backup, delete, restore
    await page.goto(url); await page.waitForTimeout(500);
    const before = await page.locator('#ideaList > *').count();
    const backup = await dl('#btnBackup'); const parsed = JSON.parse(backup.data.toString());
    check('The backup is a Song Catcher file with the recordings in it', parsed.format === 'song-catcher' && (parsed.items || []).length >= 2, backup.name);
    const bpath = path.join(require('os').tmpdir(), 'sc-test-backup-' + process.pid + '.json'); fs.writeFileSync(bpath, backup.data);
    await page.evaluate(() => indexedDB.databases().then((dbs) => Promise.all(dbs.map((d) => new Promise((r) => { const q = indexedDB.deleteDatabase(d.name); q.onsuccess = q.onerror = q.onblocked = r; })))));
    await page.goto(url); await page.waitForTimeout(800);
    check('After the browser data is cleared the list is empty', (await page.locator('#ideaList > *').count()) === 0);
    await page.setInputFiles('#fileRestore', bpath); await page.waitForTimeout(3000);
    await page.goto(url); await page.waitForTimeout(800);
    const after = await page.locator('#ideaList > *').count();
    check('Restoring the backup brings back every recording', after === before && after >= 2, before + ' before, ' + after + ' after');
    fs.unlinkSync(bpath);
    check('No page errors during the whole run', errs.length === 0, errs.join(' | '));
  } finally { await browser.close(); srv.close(); }
  console.log(count + ' browser checks: ALL PASSED');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
