// Song Catcher Suite lanes 1–2 package tests. Author: Vibe Computer Code, 2026-12-18.
// Synthetic data only; no network, real recording, API or spend.
const SC = require('../song-catcher/detect.js');
const SongLib = require('../song-catcher/songs.js');
const Suite = require('../song-catcher/suite.js');
let fails = 0, checks = 0;
const ok = (condition, message) => { checks++; console.log((condition ? 'PASS  ' : 'FAIL  ') + message); if (!condition) fails++; };
const fixedNow = Date.UTC(2026, 11, 18, 12, 0, 0);
const encoder = new TextEncoder();

async function unzip(blob) {
  const b = new Uint8Array(await blob.arrayBuffer()), v = new DataView(b.buffer), out = new Map();
  let at = 0;
  while (at + 4 <= b.length && v.getUint32(at, true) === 0x04034b50) {
    const method = v.getUint16(at + 8, true), crc = v.getUint32(at + 14, true), size = v.getUint32(at + 18, true);
    const nameLength = v.getUint16(at + 26, true), extraLength = v.getUint16(at + 28, true);
    const name = new TextDecoder().decode(b.subarray(at + 30, at + 30 + nameLength));
    const start = at + 30 + nameLength + extraLength, data = b.subarray(start, start + size);
    ok(method === 0 && SC.crc32(data) === crc, 'ZIP entry uses stored bytes and passes CRC: ' + name);
    out.set(name, data); at = start + size;
  }
  ok(v.getUint32(at, true) === 0x02014b50, 'ZIP local entries end at the central directory');
  const centralOffset = at; let centralCount = 0;
  while (at + 4 <= b.length && v.getUint32(at, true) === 0x02014b50) {
    const nameLength = v.getUint16(at + 28, true), extraLength = v.getUint16(at + 30, true), commentLength = v.getUint16(at + 32, true);
    at += 46 + nameLength + extraLength + commentLength; centralCount++;
  }
  ok(v.getUint32(at, true) === 0x06054b50 && at + 22 === b.length, 'ZIP central directory ends at one complete EOCD record');
  if (v.getUint32(at, true) === 0x06054b50) {
    ok(v.getUint16(at + 10, true) === out.size && centralCount === out.size && v.getUint32(at + 16, true) === centralOffset &&
      v.getUint32(at + 12, true) === at - centralOffset, 'ZIP EOCD counts, central size and offset match the actual entries');
  }
  return out;
}
const json = (bytes) => JSON.parse(new TextDecoder().decode(bytes));
const meta = (bytes, type) => {
  for (let i = 0; i < bytes.length - 2; i++) if (bytes[i] === 0xff && bytes[i + 1] === type) {
    const length = bytes[i + 2]; return Array.from(bytes.subarray(i + 3, i + 3 + length));
  }
  return null;
};
const idea = () => ({ id: 'idea_test', title: 'Synthetic Suite Song', source: 'recording', createdAt: 1, updatedAt: 2,
  audioName: 'synthetic.wav', audioSize: 8, notes: [
    { id: 'n1', start: 0, end: 0.5, midi: 60, edited: true, conf: 0.9 },
    { id: 'n2', start: 0.5, end: 1, midi: 64, edited: false, conf: 0.8 },
    { id: 'n3', start: 1, end: 1.5, midi: 67, edited: false, conf: 0.7 }
  ] });
const explicitSuite = () => ({ tempo: { bpm: 127, beatsPerBar: 4, origin: null,
    source: 'MASTER_CATALOG_ANALYSIS', sourceDetail: 'Synthetic test provenance' },
  key: { name: 'G', source: 'MASTER_CATALOG_ANALYSIS', sourceDetail: 'Synthetic test provenance' },
  chords: [{ start: 0, end: 0.75, chord: 'G', source: 'LOCAL_DETECTION_DRAFT' },
    { start: 0.75, end: 1.5, chord: 'Em', source: 'LOCAL_DETECTION_DRAFT' }] });

(async () => {
  // Lane 1: pending facts stay pending and the original bytes survive the ZIP exactly.
  const plain = idea(), audio = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 255]);
  plain.audioSha256 = SC.sha256(audio);
  const trappedLib = Object.assign({}, SongLib, {
    estimateTempo: () => { throw new Error('tempo guess called'); },
    keyCandidates: () => { throw new Error('key guess called'); },
    suggestChords: () => { throw new Error('chord guess called'); }
  });
  const capture = Suite.capturePackage({ idea: plain, audio: { buf: audio, name: 'synthetic.wav', mime: 'audio/wav' },
    expectedSha256: plain.audioSha256, sc: SC, lib: trappedLib, now: fixedNow, appVersion: 'test' });
  ok(capture.manifest.schema === Suite.CAPTURE_SCHEMA && capture.manifest.privacy === 'LOCAL_ONLY__NO_NETWORK_OR_API', 'Capture uses the versioned local-only schema');
  ok(capture.manifest.analysis.tempo.status === 'PENDING_ANALYSIS' && capture.manifest.analysis.key.status === 'PENDING_ANALYSIS' &&
    capture.manifest.analysis.tempo.bpm === null && capture.manifest.analysis.key.name === null, 'Capture never invents tempo or key');
  ok(capture.manifest.analysis.melody.noteCount === 3 && capture.manifest.analysis.melody.userCorrectedCount === 1 &&
    capture.manifest.analysis.notationReview.status === 'DO_NOT_KNOW', 'Capture preserves note provenance and honest review state');
  const captureFiles = await unzip(capture.blob);
  const packedAudio = captureFiles.get('audio/synthetic.wav');
  ok(packedAudio && packedAudio.length === audio.length && packedAudio.every((v, i) => v === audio[i]), 'Capture ZIP carries the original audio byte for byte');
  const captureJson = json(captureFiles.get('capture.json')), analysisJson = json(captureFiles.get('analysis/notes-and-chords.json'));
  ok(captureJson.analysis.tempo.status === 'PENDING_ANALYSIS' && analysisJson.source_audio.sha256 === plain.audioSha256 &&
    analysisJson.chords.status === 'PENDING_ANALYSIS' && analysisJson.structure.status === 'PENDING_ANALYSIS', 'Capture JSON and underlying analysis retain pending fields');
  ok(captureFiles.get('README.txt') && new TextDecoder().decode(captureFiles.get('README.txt')).includes('DO NOT KNOW'), 'Capture README carries the accuracy warning');
  for (const row of capture.manifest.files) {
    const data = captureFiles.get(row.path);
    ok(data && data.length === row.bytes && SC.sha256(data) === row.sha256, 'Capture manifest hash matches ' + row.path);
  }

  // A recorded beat is explicit user provenance; it is not an estimate.
  const beatIdea = idea(); beatIdea.beat = { bpm: 100, beats: 4 };
  const beatSuite = Suite.normalizeSuite(beatIdea, trappedLib);
  ok(beatSuite.tempo.bpm === 100 && beatSuite.tempo.beatsPerBar === 4 && beatSuite.tempo.origin === 0 &&
    beatSuite.tempo.source === 'RECORDED_BEAT_USER_SELECTED' && beatSuite.key.status === 'PENDING_ANALYSIS',
    'A user-selected recording beat travels with provenance; key still stays pending');

  // A changed original is refused, never repackaged as though it matched.
  let hashRefused = false;
  try { Suite.capturePackage({ idea: plain, audio: { buf: new Uint8Array([9, 9, 9]), name: 'synthetic.wav' }, expectedSha256: plain.audioSha256, sc: SC, lib: SongLib, now: fixedNow }); }
  catch (e) { hashRefused = /SHA-256/.test(e.message); }
  ok(hashRefused, 'Capture refuses audio whose bytes do not match the expected SHA-256');

  // Lane 2: pending facts fail closed before any output is built.
  let pending = null;
  try { Suite.notationPackage({ idea: plain, sc: SC, lib: trappedLib, now: fixedNow }); }
  catch (e) { pending = e; }
  ok(pending instanceof Suite.PendingAnalysisError && pending.fields.length === 2 && /tempo/.test(pending.fields[0]) && /key/.test(pending.fields[1]),
    'Notation refuses pending tempo and key without calling any guessing function');
  const noKey = idea(); noKey.suite = { tempo: explicitSuite().tempo, key: null, chords: [] };
  let keyPending = null;
  try { Suite.notationPackage({ idea: noKey, sc: SC, lib: SongLib, now: fixedNow }); } catch (e) { keyPending = e; }
  ok(keyPending instanceof Suite.PendingAnalysisError && keyPending.fields.length === 1 && /key/.test(keyPending.fields[0]), 'Notation names a sole missing key precisely');

  // Explicit external provenance produces all four draft outputs without local guessing.
  const rich = idea(); rich.suite = explicitSuite(); rich.audioSha256 = plain.audioSha256;
  const notation = Suite.notationPackage({ idea: rich, sc: SC, lib: trappedLib, audioSha256: plain.audioSha256,
    audioName: 'synthetic.wav', audioBytes: audio.length, now: fixedNow, appVersion: 'test', program: 0 });
  ok(notation.manifest.schema === Suite.NOTATION_SCHEMA && notation.manifest.tempo.source === 'MASTER_CATALOG_ANALYSIS' &&
    notation.manifest.key.name === 'G' && notation.manifest.notationReview.status === 'DO_NOT_KNOW', 'Notation preserves external tempo/key provenance and review state');
  ok(notation.manifest.outputs.fullNotation.scope === 'SINGLE_LINE_PLUS_OPTIONAL_CHORDS__NOT_MULTIPART_SCORE' &&
    notation.manifest.outputs.midi.scope === 'MELODY_ONLY' && notation.manifest.limitations.length >= 4, 'Notation labels its scope and limits in the manifest');
  const files = await unzip(notation.blob);
  const lead = new TextDecoder().decode(files.get('notation/lead.musicxml'));
  const full = new TextDecoder().decode(files.get('notation/full-single-line.musicxml'));
  const sheet = new TextDecoder().decode(files.get('notation/chord-sheet.txt'));
  ok(lead.includes('<part-name>Lead melody — DRAFT</part-name>') && !lead.includes('<harmony>') && lead.includes('<fifths>1</fifths>') && lead.includes('<per-minute>127</per-minute>') && lead.includes('DRAFT — human notation review required'),
    'Lead MusicXML is melody-only with explicit tempo/key and a mandatory draft warning');
  ok(full.includes('<part-name>Full single-line — DRAFT</part-name>') && full.includes('<harmony>') && full.includes('DRAFT — human notation review required'),
    'Full single-line MusicXML includes draft chords and its review warning');
  ok(sheet.includes('127 BPM') && sheet.includes('MASTER_CATALOG_ANALYSIS') && sheet.includes('LOCAL_DETECTION_DRAFT') &&
    sheet.includes('Structure: PENDING_ANALYSIS') && sheet.includes('0:00.000–0:00.750  G'), 'Plain chord sheet is readable and labels chord/structure provenance');
  const midi = files.get('notation/melody.mid'), tempo = meta(midi, 0x51), key = meta(midi, 0x59);
  ok(tempo && ((tempo[0] << 16) | (tempo[1] << 8) | tempo[2]) === 472441 && key && key[0] === 1 && key[1] === 0,
    'MIDI carries explicit 127 BPM and G-major signature, not the legacy 120 BPM default');
  ok(midi[0] === 0x4d && midi[1] === 0x54 && midi[2] === 0x68 && midi[3] === 0x64, 'MIDI has a real MThd header');
  const underlying = json(files.get('analysis/notes-and-chords.json'));
  ok(underlying.melody.notes.length === 3 && underlying.chords.segments.length === 2 && underlying.notationReview.humanVerified === false,
    'Underlying notes-and-chords JSON travels beside every notation output');
  for (const row of notation.manifest.files) {
    const data = files.get(row.path);
    ok(data && data.length === row.bytes && SC.sha256(data) === row.sha256, 'Notation manifest hash matches ' + row.path);
  }

  // Legacy MIDI behavior remains 120 BPM with no key meta when opts is absent.
  const legacy = SC.midiFile([{ start: 0, end: 0.5, midi: 60 }]), legacyTempo = meta(legacy, 0x51);
  ok(legacyTempo && ((legacyTempo[0] << 16) | (legacyTempo[1] << 8) | legacyTempo[2]) === 500000 && !meta(legacy, 0x59),
    'Existing MIDI callers keep the exact legacy 120 BPM default and no new key meta');

  // Spelling-aware signatures: pitch class alone must never choose the wrong enharmonic key.
  const keyCases = { Gb: -6, Ebm: -6, 'C#': 7, Abm: -7, Cb: -7, 'A#m': 7, G: 1, 'F#': 6, Db: -5, B: 5,
    'D#m': 6, 'G#m': 5, Bbm: -5, Cm: -3 };
  for (const [name, fifths] of Object.entries(keyCases)) {
    const signature = SongLib.keySignature(name);
    ok(signature && signature.fifths === fifths, 'Key signature spelling ' + name + ' gives ' + fifths + ' fifths');
  }
  ok(SongLib.keySignature('D#') === null, 'A theoretical unsupported major signature is DO_NOT_KNOW, not enharmonically substituted');
  let unrenderableKey = false, invalidDirectXml = false;
  try { Suite.validateSuite({ key: { name: 'G#', source: 'USER_ENTERED' } }, SongLib); } catch (e) { unrenderableKey = /key signature/i.test(e.message); }
  try { SongLib.musicXML(plain.notes, { bpm: 120, key: 'not-a-key' }); } catch (e) { invalidDirectXml = /key signature/i.test(e.message); }
  ok(unrenderableKey && invalidDirectXml, 'Suite validation and direct MusicXML both fail closed on unrenderable keys');
  const flatXml = SongLib.musicXML([{ start: 0, end: 0.5, midi: 61 }], { bpm: 120, key: 'Ebm' }).xml;
  ok(flatXml.includes('<fifths>-6</fifths>') && flatXml.includes('<mode>minor</mode>') && flatXml.includes('<step>D</step><alter>-1</alter>'),
    'Ebm MusicXML uses Gb-major fifths, minor mode and flat note spelling');
  const ebSignature = Suite.keySignature(SongLib, 'Ebm'), ebMidi = SC.midiFile([{ start: 0, end: 0.5, midi: 61 }], 0, 25,
    { bpm: 120, keySignature: ebSignature }), ebKey = meta(ebMidi, 0x59);
  ok(ebSignature.fifths === -6 && ebKey && ebKey[0] === 0xfa && ebKey[1] === 1, 'Suite MIDI uses the same Ebm signature as MusicXML');

  // Missing provenance is labeled unknown, never fabricated as USER_ENTERED; numeric strings are refused.
  const unknown = Suite.normalizeSuite({ suite: { tempo: { bpm: 120, beatsPerBar: 4 }, key: { name: 'G' },
    chords: [{ start: 0, end: 1, chord: 'G' }] } }, SongLib);
  const unknownAnalysis = Suite.analysisData({ idea: plain, suite: unknown, sc: SC, lib: SongLib });
  ok(unknown.tempo.source === 'DO_NOT_KNOW' && unknown.key.source === 'DO_NOT_KNOW' && unknown.chords[0].source === 'DO_NOT_KNOW' &&
    unknown.tempo.status === 'SUPPLIED__PROVENANCE_DO_NOT_KNOW' && unknownAnalysis.chords.status === 'PROVENANCE_DO_NOT_KNOW__REVIEW_REQUIRED',
    'Missing tempo/key/chord provenance stays DO_NOT_KNOW through double normalization');
  let unknownNotation = null;
  try { Suite.notationPackage({ idea: plain, suite: unknown, sc: SC, lib: SongLib, now: fixedNow }); } catch (e) { unknownNotation = e; }
  ok(unknownNotation instanceof Suite.PendingAnalysisError && unknownNotation.fields.length === 2 &&
    unknownNotation.fields.every((f) => /provenance/.test(f)), 'Capture may carry unknown provenance, but Lane 2 refuses to treat it as explicit');
  let numericTempo = false, numericChord = false;
  try { Suite.normalizeSuite({ suite: { tempo: { bpm: '120', beatsPerBar: 4 } } }, SongLib); } catch (e) { numericTempo = /numeric/.test(e.message); }
  try { Suite.validateSuite({ chords: [{ start: '0', end: 1, chord: 'G' }] }, SongLib); } catch (e) { numericChord = /numeric/.test(e.message); }
  ok(numericTempo && numericChord, 'Imported numeric strings are refused instead of silently coerced');

  // Draft labels and tempo metadata fail closed rather than degrading silently.
  const brokenLib = Object.assign({}, SongLib, { musicXML: () => ({ xml: '<score-partwise></score-partwise>' }) });
  let labelRefused = false, lowTempo = false, drivePath = false;
  try { Suite.notationPackage({ idea: rich, sc: SC, lib: brokenLib, now: fixedNow }); } catch (e) { labelRefused = /draft labeling/.test(e.message); }
  try { SC.midiFile([{ start: 0, end: 1, midi: 60 }], 0, 25, { bpm: 0.5 }); } catch (e) { lowTempo = /three-byte/.test(e.message); }
  try { Suite.zipBlob([{ name: 'C:/escape.txt', data: encoder.encode('no') }], SC, fixedNow); } catch (e) { drivePath = /Unsafe/.test(e.message); }
  ok(labelRefused && lowTempo && drivePath, 'Missing draft labels, unrepresentable tempo meta and drive-letter ZIP paths are refused');

  // Validation and path safety fail closed.
  let overlap = false, badSource = false, badPath = false, reservedPath = false;
  try { Suite.validateSuite({ tempo: explicitSuite().tempo, key: explicitSuite().key,
    chords: [{ start: 0, end: 1, chord: 'G' }, { start: 0.5, end: 1.5, chord: 'Em' }] }, SongLib); } catch (e) { overlap = /overlap/.test(e.message); }
  try { Suite.validateSuite({ tempo: { bpm: 100, beatsPerBar: 4, source: 'LOCAL_GUESS' } }, SongLib); } catch (e) { badSource = /provenance/.test(e.message); }
  try { Suite.zipBlob([{ name: '../escape.txt', data: encoder.encode('no') }], SC, fixedNow); } catch (e) { badPath = /Unsafe/.test(e.message); }
  try { Suite.zipBlob([{ name: 'audio/CON.txt', data: encoder.encode('no') }], SC, fixedNow); } catch (e) { reservedPath = /Unsafe/.test(e.message); }
  ok(overlap && badSource && badPath && reservedPath && Suite.safeFileName('../../CON', 'recording.wav') === 'recording.wav',
    'Overlapping chords, unknown provenance, traversal and Windows reserved package names are refused');
  const trailingDots = Suite.safeFileName('take.wav...', 'recording.wav') === 'take.wav' &&
    Suite.safeFileName('name.   ', 'recording.wav') === 'name' &&
    Suite.safeFileName('a'.repeat(179) + '.wav', 'recording.wav') === 'a'.repeat(179);
  ok(trailingDots, 'Trailing dots/spaces are stripped, including when truncation exposes a final dot');

  console.log(`\n${checks} checks, ${fails} failed`);
  console.log(fails ? '\nSOME TESTS FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
