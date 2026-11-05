// Browser check of the main flow in Chromium (Playwright), on a local server with a fresh, empty profile.
// No microphone: a synthetic recording is imported the way a person imports an audio file.
// import -> notes found -> tab (no "?", stray sounds explained) -> edit -> play -> export tab, MIDI and audio
// -> backup -> restore into a second empty profile -> the same idea, notes and tab come back.
const assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const { chromium } = (() => { try { return require('playwright'); } catch (e) { return require('/opt/node-tools/node_modules/playwright'); } })();
const SC = require('../song-catcher/detect.js');
const ROOT = path.resolve(__dirname, '../song-catcher');
let count = 0;
const check = async (name, fn) => { await fn(); count++; console.log('PASS  ' + name); };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
});
// the recording: a few spoken syllables, then a melody sung high (C5 to A5)
const SR = 44100;
function tone(midi, dur) { const f = 440 * Math.pow(2, (midi - 69) / 12), n = Math.round(dur * SR), x = new Float32Array(n); let ph = 0;
  for (let i = 0; i < n; i++) { const t = i / SR, env = Math.min(1, t / 0.03, (dur - t) / 0.04), vib = 0.35 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, t / 0.25); ph += 2 * Math.PI * f * Math.pow(2, vib / 12) / SR; let v = 0; for (let h = 1; h <= 18; h++) { if (f * h > SR / 2.2) break; v += Math.pow(10, -6 * Math.log2(h) / 20) * Math.sin(h * ph); } x[i] = v * 0.12 * env; }
  return x; }
const parts = []; const add = (x) => parts.push(x), gap = (d) => add(new Float32Array(Math.round(d * SR)));
for (const m of [45, 48, 44, 42]) { add(tone(m, 0.14)); gap(0.06); }
gap(0.3);
const MEL = [72, 72, 79, 79, 81, 81, 79, 77, 77, 76, 76, 74, 74, 72];
MEL.forEach((m, i) => { add(tone(m, i === 6 || i === 13 ? 0.8 : 0.45)); gap(0.06); });
const all = new Float32Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
const WAV = Buffer.from(SC.encodeWav(SC.floatToInt16(all), SR));

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const URL = `http://127.0.0.1:${server.address().port}/`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-flow-'));
  const wavPath = path.join(tmp, 'Talk then sing.wav'); fs.writeFileSync(wavPath, WAV);
  const b = await chromium.launch();
  const errors = [];
  const newPage = async () => { const ctx = await b.newContext({ acceptDownloads: true }); const pg = await ctx.newPage(); pg.on('pageerror', (e) => errors.push(e.message)); pg.on('dialog', (d) => d.accept()); await pg.goto(URL); await pg.waitForSelector('#btnRecord'); return { ctx, pg }; };
  const saved = async (pg, what, click) => { const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 15000 }), click()]); const p = path.join(tmp, what + '-' + dl.suggestedFilename()); await dl.saveAs(p); return { name: dl.suggestedFilename(), bytes: fs.readFileSync(p), path: p }; };
  const { pg } = await newPage();
  let tabText = '', noteCount = 0;
  await check('Importing an audio file opens it and finds the notes', async () => {
    await pg.setInputFiles('#fileAudio', wavPath);
    await pg.waitForFunction(() => /Notes: /.test(document.querySelector('#noteText').textContent), null, { timeout: 60000 });
    const sung = await pg.$eval('#noteText', (e) => e.textContent.replace('Notes: ', '').split(' '));
    noteCount = sung.length;
    assert.deepStrictEqual(sung.slice(-MEL.length), MEL.map(SC.midiName), 'the sung melody, note for note');
  });
  await check('The tab has a fret for every note, no "?", and explains the talking and the bracketed frets', async () => {
    tabText = await pg.$eval('#tab', (e) => e.textContent);
    assert.ok(!/\?/.test(tabText), 'no ? in the tab');
    assert.match(tabText, /\(\d+\)/, 'stray sounds are in brackets');
    const note = await pg.$eval('#tabNote', (e) => e.textContent);
    assert.match(note, /4 short notes \(A2, C3, G#2, F#2\) are far below or above the rest of your melody/);
    assert.match(note, /Frets in brackets/);
    assert.strictEqual(await pg.$eval('#octave', (e) => e.options[e.selectedIndex].textContent), 'Automatic (1 octave lower)');
  });
  await check('Editing: choosing an octave by hand and back, and renaming, is saved', async () => {
    await pg.selectOption('#octave', '0');
    assert.match(await pg.$eval('#tabNote', (e) => e.textContent), /The guitar plays the notes at the pitch you sang them/);
    assert.ok(!/\?/.test(await pg.$eval('#tab', (e) => e.textContent)), 'still no ?: notes out of reach are bracketed');
    await pg.selectOption('#octave', 'auto');
    await pg.fill('#title', 'Flow test idea'); await pg.press('#title', 'Tab');
    await pg.waitForFunction(() => /Saved/.test(document.querySelector('#saveState').textContent), null, { timeout: 10000 });
  });
  await check('Playback of the notes starts and stops', async () => {
    await pg.click('#pNotes'); await pg.waitForTimeout(600); await pg.click('#pStop'); await pg.waitForTimeout(200);
  });
  await check('Exports: the text tab (with brackets, no ?), MIDI and the original audio', async () => {
    const tab = await saved(pg, 'tab', () => pg.click('#xTab'));
    const t = tab.bytes.toString('utf8');
    assert.match(t, /^Flow test idea\nStandard tuning/); assert.match(t, /Frets in brackets/); assert.ok(!/\?/.test(t.split('\n').slice(-7).join('\n')));
    const midi = await saved(pg, 'midi', () => pg.click('#xMidi'));
    assert.strictEqual(midi.bytes.slice(0, 4).toString(), 'MThd');
    const audio = await saved(pg, 'audio', () => pg.click('#xAudio'));
    assert.ok(audio.bytes.equals(WAV), 'the original recording, byte for byte');
  });
  let backup;
  await check('Backup from the home screen', async () => {
    await pg.click('#goHome'); await pg.waitForSelector('#btnBackup:visible');
    backup = await saved(pg, 'backup', () => pg.click('#btnBackup'));
    assert.match(backup.name, /\.json$/);
    const j = JSON.parse(backup.bytes.toString('utf8'));
    assert.strictEqual(j.format, 'song-catcher');
  });
  await check('Restore into a second, empty browser profile brings back the idea, its notes and its tab', async () => {
    const { pg: p2 } = await newPage();
    await p2.setInputFiles('#fileRestore', backup.path);
    // restoring a single idea opens it straight away
    await p2.waitForFunction(() => /Restore finished: 1 idea restored/.test(document.querySelector('#notice').textContent), null, { timeout: 30000 });
    await p2.waitForFunction(() => document.querySelector('#title').value === 'Flow test idea' && /Notes: /.test(document.querySelector('#noteText').textContent), null, { timeout: 30000 });
    assert.strictEqual((await p2.$eval('#noteText', (e) => e.textContent)).replace('Notes: ', '').split(' ').length, noteCount);
    assert.strictEqual(await p2.$eval('#tab', (e) => e.textContent), tabText, 'the same tab');
  });
  await check('No page errors', async () => { assert.deepStrictEqual(errors, []); });
  await b.close(); server.close();
  console.log(`\n${count} browser checks passed`);
})().catch((e) => { console.error('FAIL ', e && e.stack || e); process.exit(1); });
