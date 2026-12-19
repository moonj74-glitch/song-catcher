// Suite lanes 1–2 in a real Chromium page: pending capture, fail-closed notation, explicit-fact
// downloads, storage and original-audio preservation. Synthetic audio only; port 8791.
// Author: Vibe Computer Code, 2026-12-18.
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const crypto = require('crypto');
const SC = require('../song-catcher/detect.js');
const OUT = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'sc-suite-'));
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(__dirname, '..', 'song-catcher'), PORT = 8791, MARY = path.join(__dirname, 'mary.wav');
let fails = 0;
const ok = (condition, message) => { console.log((condition ? 'PASS  ' : 'FAIL  ') + message); if (!condition) fails++; };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]), f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(r);
});
const sha = (b) => crypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
// Synthetic stereo song for the Suite/full-song chord-copy bridge; no real material.
// Fixture: Vibe Computer Code, 2026-12-18.
function makeSuiteFullSong() {
  const sr = 22050, len = 8.4, hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function tones(notes, amp) {
    const x = new Float32Array(Math.round(len * sr));
    for (const [m, a, b] of notes) for (let i = Math.round(a * sr); i < Math.round(b * sr); i++) {
      const t = i / sr, env = Math.min(1, (t - a) / 0.02, (b - t) / 0.02), ph = 2 * Math.PI * hz(m) * t;
      x[i] += amp * env * (Math.sin(ph) + 0.3 * Math.sin(2 * ph) + 0.1 * Math.sin(3 * ph));
    }
    return x;
  }
  const prog = [[48, 52, 55], [45, 48, 52], [41, 45, 48], [43, 47, 50]], sideL = [], sideR = [];
  prog.forEach(([a, b, c], i) => { const t0 = 0.2 + i * 2, t1 = t0 + 2; sideL.push([a, t0, t1], [c, t0, t1]); sideR.push([b, t0, t1]); });
  const tune = [64, 67, 64, 60, 69, 72, 69, 64, 65, 69, 72, 69, 67, 71, 74, 67];
  const v = tones(tune.map((m, i) => [m, 0.25 + i * 0.5, 0.65 + i * 0.5]), 0.2), l = tones(sideL, 0.25), r = tones(sideR, 0.25);
  const n = v.length, wav = Buffer.alloc(44 + n * 4);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 4, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(sr, 24); wav.writeUInt32LE(sr * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { wav.writeInt16LE(Math.round((v[i] + l[i]) * 32767), 44 + i * 4); wav.writeInt16LE(Math.round((v[i] + r[i]) * 32767), 46 + i * 4); }
  const file = path.join(OUT, 'suite-synthetic-stereo-song.wav'); fs.writeFileSync(file, wav, { flag: 'wx' }); return file;
}
async function unzip(file) {
  const b = fs.readFileSync(file), out = new Map(); let at = 0;
  while (at + 4 <= b.length && b.readUInt32LE(at) === 0x04034b50) {
    const method = b.readUInt16LE(at + 8), expected = b.readUInt32LE(at + 14), size = b.readUInt32LE(at + 18);
    const nl = b.readUInt16LE(at + 26), xl = b.readUInt16LE(at + 28), name = b.subarray(at + 30, at + 30 + nl).toString('utf8');
    const start = at + 30 + nl + xl, data = b.subarray(start, start + size);
    if (method !== 0 || SC.crc32(data) !== expected) throw new Error('Bad ZIP entry ' + name);
    out.set(name, data); at = start + size;
  }
  if (b.readUInt32LE(at) !== 0x02014b50) throw new Error('Missing ZIP central directory');
  return out;
}
const json = (b) => JSON.parse(b.toString('utf8'));
const meta = (b, type) => {
  for (let i = 0; i < b.length - 2; i++) if (b[i] === 0xff && b[i + 1] === type) return Array.from(b.subarray(i + 3, i + 3 + b[i + 2]));
  return null;
};
async function grab(p, selector, name) {
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click(selector)]);
  const file = path.join(OUT, name); await d.saveAs(file); return { file, suggested: d.suggestedFilename() };
}

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const browser = await chromium.launch(process.env.SC_BROWSER_EXECUTABLE ? { executablePath: process.env.SC_BROWSER_EXECUTABLE } : {});
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 390, height: 844 } });
  const p = await context.newPage(), errors = []; let downloadCount = 0;
  p.on('pageerror', (e) => errors.push(e.message)); p.on('download', () => downloadCount++); p.on('dialog', (d) => d.accept());
  await p.goto(`http://localhost:${PORT}/`);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db && window.SongSuite, null, { timeout: 15000 });
  await p.setInputFiles('#fileAudio', MARY);
  await p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 60000 });
  const ideaId = await p.evaluate(() => SongCatcher.cur.idea.id);
  ok(await p.isVisible('#suiteCard') && await p.inputValue('#suiteBpm') === '' && await p.inputValue('#suiteKey') === '',
    'The Suite boots in Chromium with tempo and key pending, not automatic guesses');
  ok((await p.textContent('#suiteStatus')).includes('PENDING'), 'The page states the pending analysis honestly');

  const capture = await grab(p, '#suiteCapture', 'pending-capture.zip');
  const captureFiles = await unzip(capture.file), captureJson = json(captureFiles.get('capture.json'));
  ok(/Lane 1 capture\.zip$/.test(capture.suggested) && captureJson.analysis.tempo.status === 'PENDING_ANALYSIS' && captureJson.analysis.key.status === 'PENDING_ANALYSIS',
    'The actual Lane 1 download preserves pending tempo and key');
  const original = fs.readFileSync(MARY), packed = captureFiles.get('audio/mary.wav');
  ok(packed && sha(packed) === sha(original) && captureJson.originalAudio.sha256 === sha(original), 'The browser capture ZIP contains the exact imported audio and its SHA-256');
  ok(captureFiles.has('analysis/notes-and-chords.json') && captureFiles.has('README.txt'), 'The browser capture includes underlying data and its honesty README');

  const beforeRefusal = downloadCount;
  await p.click('#suiteNotation');
  await p.waitForFunction(() => document.querySelector('#notice').textContent.includes('required facts are pending'), null, { timeout: 5000 });
  ok(downloadCount === beforeRefusal && (await p.textContent('#notice')).includes('No tempo or key was guessed'), 'Clicking Lane 2 while pending creates no download and explains the refusal');

  await p.fill('#suiteBpm', '120'); await p.dispatchEvent('#suiteBpm', 'change');
  await p.selectOption('#suiteBeats', '4'); await p.selectOption('#suiteKey', 'G');
  await p.waitForTimeout(500);
  await p.click('#suiteBpmUp'); await p.waitForTimeout(400);
  ok(await p.inputValue('#suiteBpm') === '125', 'The +5 BPM control changes only the explicit Suite tempo');
  await p.click('#suiteBpmDown'); await p.waitForTimeout(500);
  const storedSuite = await p.evaluate(async (id) => (await SCCore.store.get('ideas', id)).suite, ideaId);
  ok(storedSuite && storedSuite.tempo.bpm === 120 && storedSuite.tempo.beatsPerBar === 4 && storedSuite.key.name === 'G' &&
    storedSuite.tempo.source === 'USER_ENTERED' && storedSuite.key.source === 'USER_ENTERED', 'Explicit tempo/key and their user provenance are saved with the idea');

  const fingerprintChecks = await p.evaluate(() => {
    const copy = (x) => JSON.parse(JSON.stringify(x));
    const original = copy(SongCatcher.cur.idea);
    original.suite = {
      tempo: { bpm: 120, beatsPerBar: 4, origin: null, source: 'USER_ENTERED', sourceDetail: '' },
      key: { name: 'G', source: 'USER_ENTERED', sourceDetail: '' },
      chords: [{ start: 0, end: 1, chord: 'G', source: 'USER_ENTERED', sourceDetail: '' }]
    };
    const reordered = copy(original);
    reordered.suite = {
      chords: [{ sourceDetail: '', source: 'USER_ENTERED', chord: 'G', end: 1, start: 0, derived: 'ignored' }],
      key: { sourceDetail: '', source: 'USER_ENTERED', name: 'G', status: 'DERIVED__IGNORED' },
      tempo: { sourceDetail: '', source: 'USER_ENTERED', origin: null, beatsPerBar: 4, bpm: 120, status: 'DERIVED__IGNORED' },
      unknown: 'ignored'
    };
    const extra = copy(original);
    extra.suite.tempo.unknown = 'ignored'; extra.suite.unknown = true; extra.suite.chords[0].status = 'DERIVED__IGNORED';
    const changedTempo = copy(original); changedTempo.suite.tempo.bpm = 121;
    const changedChord = copy(original); changedChord.suite.chords[0].chord = 'A';
    const legacyKey = (idea) => {
      const g = idea.guitar;
      const gt = g && ((g.tuning && g.tuning !== 'standard') || +g.capo) ? [g.tuning || 'standard', +g.capo || 0] : null;
      const hasTempo = idea.suite && Object.prototype.hasOwnProperty.call(idea.suite, 'tempo');
      const effective = hasTempo ? idea.suite.tempo : (idea.beat ? { recordedBeat: idea.beat } : null);
      const suite = idea.suite || idea.beat ? [{ tempo: effective,
        key: idea.suite ? idea.suite.key || null : null, chords: idea.suite ? idea.suite.chords || [] : [] }] : null;
      const body = JSON.stringify([idea.title, String(idea.octaveMode == null ? 'auto' : idea.octaveMode),
        (idea.notes || []).map((n) => [n.start, n.end, n.midi, !!n.edited, SC.protectedSpan(n)]), idea.cleared || []]
        .concat(gt ? [gt] : [], suite || []));
      return 'k4-' + (idea.audioSha256 || 'unchecked') + '-' + SC.sha256(new TextEncoder().encode(body));
    };
    const legacyMarked = copy(original); legacyMarked.verifiedKey = legacyKey(original); legacyMarked.verifiedAt = 1;
    const legacyChanged = copy(legacyMarked); legacyChanged.suite.tempo.bpm = 121;
    return {
      reorderedSame: SongCatcher.contentKey(original) === SongCatcher.contentKey(reordered),
      extraIgnored: SongCatcher.contentKey(original) === SongCatcher.contentKey(extra),
      tempoChanges: SongCatcher.contentKey(original) !== SongCatcher.contentKey(changedTempo),
      chordChanges: SongCatcher.contentKey(original) !== SongCatcher.contentKey(changedChord),
      legacyAccepted: SongCatcher.exportStatus(legacyMarked, true).ok === true,
      legacyChangedRejected: SongCatcher.exportStatus(legacyChanged, true).ok === false
    };
  });
  ok(Object.values(fingerprintChecks).every(Boolean),
    'Suite fingerprints ignore order/derived/unknown fields, retain real edits, and accept only matching legacy marks');

  const notation = await grab(p, '#suiteNotation', 'explicit-notation.zip');
  const files = await unzip(notation.file), manifest = json(files.get('notation.json'));
  ok(/Lane 2 notation draft\.zip$/.test(notation.suggested) && manifest.tempo.bpm === 120 && manifest.key.name === 'G' && manifest.notationReview.status === 'DO_NOT_KNOW',
    'The actual Lane 2 download carries explicit facts and DO NOT KNOW review state');
  const lead = files.get('notation/lead.musicxml').toString('utf8'), full = files.get('notation/full-single-line.musicxml').toString('utf8');
  const sheet = files.get('notation/chord-sheet.txt').toString('utf8'), midi = files.get('notation/melody.mid');
  ok(lead.includes('<per-minute>120</per-minute>') && !lead.includes('<harmony>') && full.includes('<part-name>Full single-line — DRAFT</part-name>'),
    'Browser downloads contain distinct lead and full single-line MusicXML drafts');
  ok(sheet.includes('120 BPM') && sheet.includes('USER_ENTERED') && sheet.includes('Chords: PENDING_ANALYSIS'), 'The plain chord sheet does not invent missing chords or structure');
  const tempo = meta(midi, 0x51), key = meta(midi, 0x59);
  ok(tempo && ((tempo[0] << 16) | (tempo[1] << 8) | tempo[2]) === 500000 && key && key[0] === 1 && key[1] === 0,
    'Browser MIDI contains the explicit 120 BPM and G-major metadata');
  ok(files.has('analysis/notes-and-chords.json') && manifest.outputs.midi.scope === 'MELODY_ONLY' && manifest.outputs.fullNotation.scope.includes('NOT_MULTIPART_SCORE'),
    'Browser notation includes underlying data and explicit scope limits');

  const storedAudio = await p.evaluate(async (id) => Array.from(new Uint8Array((await SCCore.store.get('audio', id)).buf)), ideaId);
  ok(sha(Buffer.from(storedAudio)) === sha(original), 'Capture, notation, tempo buttons and downloads leave the stored original unchanged');
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db && window.SongSuite, null, { timeout: 15000 });
  const afterReload = await p.evaluate(async (id) => (await SCCore.store.get('ideas', id)).suite, ideaId);
  ok(afterReload && afterReload.tempo.bpm === 120 && afterReload.key.name === 'G', 'Explicit Suite facts survive a real page reload');

  // A recorded-beat fallback remains fallback when only the key changes, and is fingerprinted.
  await p.evaluate(async (id) => {
    const i = await SCCore.store.get('ideas', id);
    i.beat = { bpm: 100, beats: 4 };
    i.suite = { key: { name: 'G', source: 'USER_ENTERED', sourceDetail: '' }, chords: [] };
    await SCCore.store.put('ideas', i);
  }, ideaId);
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db && window.SongSuite, null, { timeout: 15000 });
  await p.evaluate((id) => SCCore.openIdea(id), ideaId);
  await p.waitForSelector('#edit:not([hidden])');
  ok(await p.inputValue('#suiteBpm') === '100', 'The recorded-beat fallback is visible without becoming a stored Suite tempo');
  await p.selectOption('#suiteKey', 'A'); await p.waitForTimeout(500);
  const fallbackStored = await p.evaluate(async (id) => (await SCCore.store.get('ideas', id)).suite, ideaId);
  const fallbackEffective = await p.evaluate(() => SongSuite.normalizeSuite(SongCatcher.cur.idea, SongLib).tempo);
  ok(fallbackStored && !Object.prototype.hasOwnProperty.call(fallbackStored, 'tempo') && fallbackStored.key.name === 'A' &&
    fallbackEffective.bpm === 100 && fallbackEffective.source === 'RECORDED_BEAT_USER_SELECTED', 'Editing only the key does not materialize the recorded-beat fallback');
  const beatFingerprinted = await p.evaluate(() => {
    const before = SongCatcher.contentKey(SongCatcher.cur.idea), changed = JSON.parse(JSON.stringify(SongCatcher.cur.idea));
    changed.beat.bpm = 101; return before !== SongCatcher.contentKey(changed);
  });
  ok(beatFingerprinted, 'When Suite facts use the recorded-beat fallback, that effective tempo is inside the fingerprint');
  const bareBeatFingerprinted = await p.evaluate(() => {
    const original = JSON.parse(JSON.stringify(SongCatcher.cur.idea)), changed = JSON.parse(JSON.stringify(original));
    delete original.suite; delete changed.suite; changed.beat.bpm += 1;
    return SongCatcher.contentKey(original) !== SongCatcher.contentKey(changed);
  });
  ok(bareBeatFingerprinted, 'Recorded-beat tempo is fingerprinted even when no Suite object exists');
  await p.selectOption('#suiteBeats', '3'); await p.waitForTimeout(500);
  const beatsEdited = await p.evaluate(async (id) => (await SCCore.store.get('ideas', id)).suite, ideaId);
  ok(beatsEdited.tempo.bpm === 100 && beatsEdited.tempo.beatsPerBar === 3 && beatsEdited.tempo.source === 'USER_EDITED' &&
    /RECORDED_BEAT_USER_SELECTED/.test(beatsEdited.tempo.sourceDetail || '') && beatsEdited.tempo.origin === null,
    'A beats-per-bar-only edit records USER_EDITED with prior provenance and clears the old beat origin');

  // Export/restore a valid imported spelling outside CHORD_KEYS, then edit tempo without losing it.
  await p.evaluate(async (id) => {
    const i = await SCCore.store.get('ideas', id);
    i.suite = { tempo: { bpm: 120, beatsPerBar: 4, origin: null, source: 'OTHER_DOCUMENTED_SOURCE', sourceDetail: 'restore test' },
      key: { name: 'Gb', source: 'OTHER_DOCUMENTED_SOURCE', sourceDetail: 'restore test' }, chords: [] };
    await SCCore.store.put('ideas', i);
  }, ideaId);
  await p.evaluate((id) => SCCore.openIdea(id), ideaId);
  await p.waitForSelector('#edit:not([hidden])');
  ok(await p.inputValue('#suiteKey') === 'Gb', 'A valid imported Gb spelling gets a real dropdown option instead of rendering blank');
  const copy = await grab(p, '#xCopy', 'custom-suite-copy.json');
  const copyJson = JSON.parse(fs.readFileSync(copy.file, 'utf8'));
  ok(copyJson.items && copyJson.items[0].idea.suite.key.name === 'Gb' && copyJson.items[0].idea.suite.tempo.bpm === 120,
    'The Song Catcher copy carries the custom key and explicit tempo');

  const context2 = await browser.newContext({ acceptDownloads: true, viewport: { width: 390, height: 844 } });
  const p2 = await context2.newPage(); p2.on('pageerror', (e) => errors.push(e.message)); p2.on('dialog', (d) => d.accept());
  await p2.goto(`http://localhost:${PORT}/`);
  await p2.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db && window.SongSuite, null, { timeout: 15000 });
  await p2.setInputFiles('#fileRestore', copy.file);
  let restored = [];
  for (let i = 0; i < 40 && !restored.length; i++) { await p2.waitForTimeout(250); restored = await p2.evaluate(() => SCCore.store.all('ideas')); }
  const restoreNotice = await p2.textContent('#notice');
  ok(restored.length === 1 && restored[0].suite.key.name === 'Gb' && restored[0].suite.key.source === 'OTHER_DOCUMENTED_SOURCE' &&
    restored[0].suite.tempo.bpm === 120, 'Backup/restore preserves the custom Suite key, tempo and provenance');
  if (!restored.length) throw new Error('Restore produced no idea: ' + restoreNotice);
  await p2.evaluate((id) => SCCore.openIdea(id), restored[0].id);
  await p2.waitForSelector('#edit:not([hidden])');
  await p2.click('#suiteBpmUp'); await p2.waitForTimeout(500);
  const restoredEdited = await p2.evaluate(async (id) => (await SCCore.store.get('ideas', id)).suite, restored[0].id);
  ok(restoredEdited.tempo.bpm === 125 && restoredEdited.key.name === 'Gb' && restoredEdited.tempo.source === 'USER_EDITED' &&
    /OTHER_DOCUMENTED_SOURCE/.test(restoredEdited.tempo.sourceDetail || ''), 'A later tempo edit preserves the custom key and records USER_EDITED with its prior provenance');

  // Damaged stored Suite data is contained to the Suite card, not the whole Capture screen.
  await p2.evaluate(async (id) => {
    const i = await SCCore.store.get('ideas', id); i.suite.tempo.bpm = 999; await SCCore.store.put('ideas', i);
  }, restored[0].id);
  await p2.evaluate((id) => SCCore.openIdea(id), restored[0].id);
  await p2.waitForSelector('#edit:not([hidden])');
  ok((await p2.textContent('#suiteStatus')).includes('Suite facts are damaged') && await p2.isDisabled('#suiteNotation'),
    'Damaged Suite data shows a local warning and disables export without crashing Capture');
  await context2.close();

  // The full-song chord-track button copies real detected rows into the Suite and Lane 2, with honest provenance.
  const context3 = await browser.newContext({ acceptDownloads: true, viewport: { width: 390, height: 844 } });
  const p3 = await context3.newPage(); p3.on('pageerror', (e) => errors.push(e.message)); p3.on('dialog', (d) => d.accept());
  await p3.goto(`http://localhost:${PORT}/`);
  await p3.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db && window.SongSuite, null, { timeout: 15000 });
  const fullSong = makeSuiteFullSong(), fullOriginal = fs.readFileSync(fullSong);
  await p3.setInputFiles('#fileAudio', fullSong);
  await p3.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 60000 });
  const fullIdeaId = await p3.evaluate(() => SongCatcher.cur.idea.id);
  await p3.fill('#suiteBpm', '120'); await p3.dispatchEvent('#suiteBpm', 'change');
  await p3.selectOption('#suiteKey', 'G'); await p3.waitForTimeout(500);
  await p3.click('#fsChords'); await p3.waitForSelector('#fsTrack .fs-row', { timeout: 30000 });
  ok(!(await p3.isDisabled('#suiteUseFsChords')), 'Finding a full-song chord track enables the Suite chord-copy button');
  await p3.click('#suiteUseFsChords'); await p3.waitForTimeout(500);
  const copiedChords = await p3.evaluate(async (id) => (await SCCore.store.get('ideas', id)).suite.chords, fullIdeaId);
  const detectedRows = await p3.$$eval('#fsTrack .fs-row select', (rows) => rows.filter((r) => r.value !== 'N').length);
  ok(copiedChords.length === detectedRows && detectedRows > 0 && copiedChords.every((c) => c.source === 'LOCAL_DETECTION_DRAFT'),
    'The chord-copy button preserves every detected row as LOCAL_DETECTION_DRAFT');
  const secondChord = await p3.$eval('#fsTrack .fs-row:nth-child(2) select', (s) => s.value), replacement = secondChord === 'C' ? 'D' : 'C';
  await p3.selectOption('#fsTrack .fs-row:nth-child(2) select', replacement); await p3.click('#suiteUseFsChords'); await p3.waitForTimeout(500);
  const editedChords = await p3.evaluate(async (id) => (await SCCore.store.get('ideas', id)).suite.chords, fullIdeaId);
  ok(editedChords.length === copiedChords.length && editedChords.every((c) => c.source === 'USER_EDITED') && editedChords.some((c) => c.chord === replacement),
    'Copying an edited full-song track labels the Suite rows USER_EDITED');
  const chordNotation = await grab(p3, '#suiteNotation', 'full-song-chords-notation.zip');
  const chordFiles = await unzip(chordNotation.file), chordManifest = json(chordFiles.get('notation.json'));
  ok(chordManifest.chords.segments.length === editedChords.length && chordManifest.chords.segments.every((c) => c.source === 'USER_EDITED') &&
    chordManifest.tempo.bpm === 120 && chordManifest.key.name === 'G', 'Lane 2 carries the copied chord rows and their edited provenance into the actual download');
  const fullStored = await p3.evaluate(async (id) => { const a = await SCCore.store.get('audio', id), i = await SCCore.store.get('ideas', id);
    return { crc: SC.crc32(new Uint8Array(a.buf)), bytes: a.buf.byteLength, hasChordTrack: Object.prototype.hasOwnProperty.call(i, 'chordTrack') }; }, fullIdeaId);
  ok(fullStored.crc === SC.crc32(fullOriginal) && fullStored.bytes === fullOriginal.length && !fullStored.hasChordTrack,
    'Chord detection, Suite copying and notation leave the original audio byte-identical and do not persist a separate chordTrack');
  await context3.close();

  const widths = await p.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  ok(widths.scroll <= widths.client + 1, 'The phone-sized page has no document-level horizontal overflow');
  ok(errors.length === 0, 'No browser script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close(); server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
