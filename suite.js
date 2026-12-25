/* Song Catcher Suite lanes 1–2: local capture and draft notation packages.
   Author: Vibe Computer Code, 2026-12-18.
   No network, no API, no tempo/key estimation. Original audio is only read.
   Works in the browser (window.SongSuite) and Node (module.exports). */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SongSuite = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const CAPTURE_SCHEMA = 'song-catcher-capture-v1';
  const NOTATION_SCHEMA = 'song-catcher-notation-v1';
  const ANALYSIS_SCHEMA = 'song-catcher-analysis-v1';
  const TEMPO_SOURCES = new Set(['USER_ENTERED', 'USER_EDITED', 'RECORDED_BEAT_USER_SELECTED', 'MASTER_CATALOG_ANALYSIS', 'OTHER_DOCUMENTED_SOURCE', 'DO_NOT_KNOW']);
  const CHORD_SOURCES = new Set(['USER_ENTERED', 'USER_EDITED', 'LOCAL_DETECTION_DRAFT', 'DOCUMENTED_SOURCE', 'DO_NOT_KNOW']);
  const BEATS = new Set([2, 3, 4, 6]);
  const encoder = new TextEncoder();

  class PendingAnalysisError extends Error {
    constructor(fields) {
      super('Notation package not created; required facts are pending: ' + fields.join(', ') + '. No tempo or key was guessed.');
      this.name = 'PendingAnalysisError';
      this.fields = fields;
    }
  }

  const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const cleanText = (v, max = 500) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  const iso = (value) => {
    const d = value == null ? new Date() : new Date(value);
    if (!Number.isFinite(d.getTime())) throw new Error('Package creation time is invalid');
    return d.toISOString();
  };
  const bytes = (value) => {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new Error('Package file data must be bytes');
  };
  const textBytes = (text) => encoder.encode(String(text));
  const jsonBytes = (value) => textBytes(JSON.stringify(value, null, 2) + '\n');
  const xmlEscape = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const reservedFileName = (name) => /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(String(name || ''));
  function safeFileName(value, fallback) {
    let name = cleanText(value, 180).replace(/\\/g, '/').split('/').pop()
      .replace(/[<>:"|?*]/g, '-').replace(/^\.+/, '').trim();
    // Strip after truncation too, so a long name cannot end in a dot/space.
    name = name.slice(0, 180).replace(/[. ]+$/, '');
    if (!name || name === '.' || name === '..' || reservedFileName(name)) name = fallback;
    if (reservedFileName(name)) name = 'recording.wav';
    return name;
  }

  function safeTitle(value) {
    return cleanText(value, 70).replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim() || 'Song idea';
  }

  function pendingTempo() {
    return { status: 'PENDING_ANALYSIS', bpm: null, beatsPerBar: null, origin: null, source: null, sourceDetail: '' };
  }

  function sourceName(raw, allowed, label) {
    if (raw == null || raw === '') return 'DO_NOT_KNOW';
    if (typeof raw !== 'string') throw new Error('Suite ' + label + ' provenance must be text or DO_NOT_KNOW');
    const source = cleanText(raw, 80);
    if (!allowed.has(source)) throw new Error('Suite ' + label + ' provenance is not accepted');
    return source;
  }
  const suppliedStatus = (source) => source === 'DO_NOT_KNOW' ? 'SUPPLIED__PROVENANCE_DO_NOT_KNOW' : 'SUPPLIED__NOT_LOCALLY_GUESSED';

  function normalizeTempo(raw) {
    if (!object(raw) || raw.bpm == null || raw.bpm === '') return pendingTempo();
    const bpm = raw.bpm, beatsPerBar = raw.beatsPerBar;
    if (typeof bpm !== 'number' || !Number.isInteger(bpm) || bpm < 30 || bpm > 260) throw new Error('Suite tempo must be a numeric whole number from 30 to 260 BPM');
    if (typeof beatsPerBar !== 'number' || !BEATS.has(beatsPerBar)) throw new Error('Suite tempo needs a numeric 2, 3, 4, or 6 beats per bar');
    const origin = raw.origin == null || raw.origin === '' ? null : raw.origin;
    if (origin != null && (typeof origin !== 'number' || !Number.isFinite(origin) || origin < 0)) throw new Error('Suite beat origin is invalid');
    const source = sourceName(raw.source, TEMPO_SOURCES, 'tempo');
    return { status: suppliedStatus(source), bpm, beatsPerBar, origin,
      source, sourceDetail: cleanText(raw.sourceDetail, 500) };
  }

  function pendingKey() {
    return { status: 'PENDING_ANALYSIS', name: null, source: null, sourceDetail: '' };
  }

  function normalizeKey(raw, lib) {
    if (!object(raw) || raw.name == null || raw.name === '') return pendingKey();
    if (typeof raw.name !== 'string') throw new Error('Suite key name must be text');
    const name = cleanText(raw.name, 30);
    if (!lib || typeof lib.parseKey !== 'function' || !lib.parseKey(name)) throw new Error('Suite key is not recognized; leave it pending rather than guessing');
    const source = sourceName(raw.source, TEMPO_SOURCES, 'key');
    return { status: suppliedStatus(source), name, source, sourceDetail: cleanText(raw.sourceDetail, 500) };
  }

  function normalizeChords(raw, lib) {
    if (raw == null) return [];
    if (!Array.isArray(raw) || raw.length > 20000) throw new Error('Suite chord track is invalid or too large');
    const out = raw.map((row, i) => {
      if (!object(row)) throw new Error('Suite chord row ' + (i + 1) + ' is invalid');
      const start = row.start, end = row.end;
      if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw new Error('Suite chord row ' + (i + 1) + ' has invalid numeric times');
      if (typeof row.chord !== 'string') throw new Error('Suite chord row ' + (i + 1) + ' needs a text chord');
      const chord = cleanText(row.chord, 40);
      if (!chord || (lib && typeof lib.parseChord === 'function' && !lib.parseChord(chord))) throw new Error('Suite chord row ' + (i + 1) + ' has an unrecognized chord');
      const source = sourceName(row.source, CHORD_SOURCES, 'chord');
      return { start, end, chord, source, sourceDetail: cleanText(row.sourceDetail, 500) };
    }).sort((a, b) => a.start - b.start || a.end - b.end);
    for (let i = 1; i < out.length; i++) if (out[i].start < out[i - 1].end - 1e-9) throw new Error('Suite chord rows overlap; their notation ownership would be ambiguous');
    return out;
  }

  function validRecordedBeat(beat) {
    return object(beat) && Number.isInteger(beat.bpm) && beat.bpm >= 30 && beat.bpm <= 260 && BEATS.has(beat.beats);
  }

  function normalizeSuite(idea, lib) {
    idea = object(idea) ? idea : {};
    const raw = object(idea.suite) ? idea.suite : {};
    let tempoRaw = has(raw, 'tempo') ? raw.tempo : null;
    if (!has(raw, 'tempo') && validRecordedBeat(idea.beat)) {
      tempoRaw = { bpm: idea.beat.bpm, beatsPerBar: idea.beat.beats, origin: 0,
        source: 'RECORDED_BEAT_USER_SELECTED', sourceDetail: 'The beat Jason selected while recording' };
    }
    return { tempo: normalizeTempo(tempoRaw), key: normalizeKey(has(raw, 'key') ? raw.key : null, lib),
      chords: normalizeChords(has(raw, 'chords') ? raw.chords : [], lib) };
  }

  function validateSuite(raw, lib) {
    if (raw == null) return true;
    if (!object(raw)) throw new Error('Suite details are damaged');
    const normalized = normalizeSuite({ suite: raw }, lib);
    if (normalized.key.name && lib && typeof lib.keySignature === 'function' && !lib.keySignature(normalized.key.name)) {
      throw new Error('Suite key signature is DO NOT KNOW for ' + normalized.key.name + '; import refused because notation cannot render it');
    }
    return true;
  }

  function noteRows(idea, sc) {
    const notes = idea && Array.isArray(idea.notes) ? idea.notes : [];
    return notes.map((n, i) => {
      if (!object(n) || !Number.isFinite(n.start) || !Number.isFinite(n.end) || n.start < 0 || n.end <= n.start ||
          !Number.isInteger(n.midi) || n.midi < 0 || n.midi > 127) throw new Error('Idea note ' + (i + 1) + ' is invalid');
      return { id: cleanText(n.id, 100) || 'note_' + (i + 1), start: n.start, end: n.end, midi: n.midi,
        name: sc && typeof sc.midiName === 'function' ? sc.midiName(n.midi) : String(n.midi),
        edited: n.edited === true, ...(n.transposed === true ? { transposed: true } : {}), confidence: Number.isFinite(n.conf) ? n.conf : null };
    }).sort((a, b) => a.start - b.start || a.end - b.end);
  }

  function analysisData(options) {
    const { idea, sc, lib } = options;
    const suite = options.suite ? normalizeSuite({ suite: options.suite }, lib) : normalizeSuite(idea, lib), notes = noteRows(idea, sc);
    const edited = notes.filter((n) => n.edited).length;
    const chordSources = new Set(suite.chords.map((c) => c.source));
    const chordStatus = !suite.chords.length ? 'PENDING_ANALYSIS' :
      chordSources.has('DO_NOT_KNOW') ? 'PROVENANCE_DO_NOT_KNOW__REVIEW_REQUIRED' :
      [...chordSources].every((s) => s === 'USER_ENTERED' || s === 'USER_EDITED' || s === 'DOCUMENTED_SOURCE') ?
        'SUPPLIED__NOT_LOCALLY_GUESSED' : 'LOCAL_DETECTION_DRAFT__REVIEW_REQUIRED';
    return {
      schema: ANALYSIS_SCHEMA,
      idea: { id: cleanText(idea.id, 120), title: cleanText(idea.title, 100), source: cleanText(idea.source, 80),
        createdAt: idea.createdAt || null, updatedAt: idea.updatedAt || null },
      source_audio: { sha256: options.audioSha256 || idea.audioSha256 || null,
        fileName: cleanText(options.audioName || idea.audioName, 180), bytes: Number.isFinite(options.audioBytes) ? options.audioBytes : (idea.audioSize || null) },
      melody: { status: notes.length ? (edited ? 'LOCAL_DETECTION_PLUS_USER_CORRECTIONS__REVIEW_REQUIRED' : 'LOCAL_DETECTION_DRAFT__REVIEW_REQUIRED') : 'PENDING_ANALYSIS',
        noteCount: notes.length, userCorrectedCount: edited, notes, humanVerified: false, accuracy: 'DO_NOT_KNOW' },
      tempo: suite.tempo,
      key: suite.key,
      chords: { status: chordStatus, segments: suite.chords, humanVerified: false, accuracy: 'DO_NOT_KNOW' },
      structure: { status: 'PENDING_ANALYSIS', sections: [], note: 'No song sections were invented' },
      notationReview: { status: 'DO_NOT_KNOW', humanVerified: false, humanReader: null,
        required: 'A human notation reader must check the outputs against the recording before they are called done' }
    };
  }

  function handoffs() {
    return {
      lyricTimer: { status: 'NOT_RUN_BY_SUITE', handoff: 'Original audio plus analysis/notes-and-chords.json; lyric-timer remains a separate tool' },
      recordingCommandCenter: { status: 'NOT_RUN_BY_SUITE', handoff: 'Original audio and SHA-256 can be imported by RCC; RCC remains a separate tool' },
      suno: { status: 'NOT_RUN_BY_SUITE', handoff: 'Capture JSON, melody, explicit tempo/key and chord provenance travel together; no Suno call was made' },
      videoPipeline: { status: 'NOT_RUN_BY_SUITE', handoff: 'Use the existing pipeline-bridges job.json pattern; the suite does not rebuild video tools' }
    };
  }

  function packageReadme(kind) {
    return 'Song Catcher Suite ' + kind + ' — local draft package\n' +
      'Built by the Song Catcher Suite module authored by Vibe Computer Code, 2026-12-18.\n\n' +
      'No network or paid API was used. Tempo and key are included only when explicitly supplied with provenance; pending fields are not guesses.\n' +
      'Melody, chords, rhythm and structure are drafts. Accuracy is DO NOT KNOW until listening and human notation review are complete.\n' +
      'Notation scope is single-line melody plus optional chords, not a note-perfect multipart transcription of a dense mix.\n' +
      'MusicXML rhythm is rounded to sixteenth notes. MIDI contains the melody only. Original audio, when included, is byte-for-byte unchanged.\n' +
      'Lyric-timer, RCC, Suno and video tools remain separate; this package only supplies handoff data.\n';
  }

  function dosDateTime(value) {
    const d = new Date(value == null ? Date.now() : value), year = Math.max(1980, Math.min(2107, d.getUTCFullYear()));
    return { time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
      date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate() };
  }

  function zipBlob(entries, sc, now) {
    if (!sc || typeof sc.crc32 !== 'function') throw new Error('ZIP requires the local CRC-32 implementation');
    if (!Array.isArray(entries) || !entries.length || entries.length > 65535) throw new Error('ZIP entry count is invalid');
    const stamp = dosDateTime(now), parts = [], central = [];
    let offset = 0, total = 0;
    const names = new Set();
    const u16 = (v) => [v & 255, (v >>> 8) & 255];
    const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    for (const entry of entries) {
      const name = cleanText(entry.name, 500).replace(/\\/g, '/');
      const segments = name.split('/');
      if (!name || name.startsWith('/') || name.includes(':') || names.has(name) || segments.some((part) => !part || part === '.' || part === '..' || reservedFileName(part) || /[<>:"|?*]/.test(part) || /[. ]$/.test(part))) {
        throw new Error('Unsafe or duplicate ZIP path: ' + name);
      }
      names.add(name);
      const data = bytes(entry.data), nameBytes = textBytes(name), crc = sc.crc32(data);
      if (data.length > 0xffffffff || offset > 0xffffffff) throw new Error('ZIP is too large for this package writer');
      const local = new Uint8Array(30 + nameBytes.length), v = new DataView(local.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true);
      v.setUint16(8, 0, true); v.setUint16(10, stamp.time, true); v.setUint16(12, stamp.date, true);
      v.setUint32(14, crc, true); v.setUint32(18, data.length, true); v.setUint32(22, data.length, true);
      v.setUint16(26, nameBytes.length, true); v.setUint16(28, 0, true); local.set(nameBytes, 30);
      parts.push(local, data);
      const c = new Uint8Array(46 + nameBytes.length), cv = new DataView(c.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true); cv.setUint16(12, stamp.time, true); cv.setUint16(14, stamp.date, true);
      cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true); cv.setUint16(30, 0, true); cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true); cv.setUint16(36, 0, true); cv.setUint32(38, 0, true); cv.setUint32(42, offset, true);
      c.set(nameBytes, 46); central.push(c);
      const size = local.length + data.length; offset += size; total += size;
      if (total > 1024 * 1024 * 1024) throw new Error('Suite package exceeds the 1 GB safety limit');
    }
    const centralSize = central.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true); ev.setUint16(20, 0, true);
    return new Blob(parts.concat(central, [end]), { type: 'application/zip' });
  }

  function fileRows(entries, sc) {
    return entries.map((entry) => {
      const data = bytes(entry.data);
      return { path: entry.name, role: entry.role || 'data', bytes: data.length, sha256: sc.sha256(data) };
    });
  }

  function finishPackage(manifest, entries, manifestName, sc, now) {
    manifest.files = fileRows(entries, sc);
    const all = entries.concat([{ name: manifestName, role: 'manifest', data: jsonBytes(manifest) }]);
    return { manifest, entries: all, blob: zipBlob(all, sc, now) };
  }

  function capturePackage(options) {
    const { idea, audio, sc, lib } = options;
    if (!object(idea) || !object(audio)) throw new Error('Capture package needs an idea and its original audio');
    const audioBytes = bytes(audio.buf || audio.data || audio);
    if (!audioBytes.length) throw new Error('Capture package refuses empty audio');
    const sha256 = sc.sha256(audioBytes);
    const expected = options.expectedSha256 || audio.sha256 || idea.audioSha256;
    if (expected && expected !== sha256) throw new Error('Original audio does not match its saved SHA-256; package refused');
    const audioName = safeFileName(audio.name || idea.audioName, 'recording.wav');
    const analysis = analysisData({ idea, sc, lib, suite: options.suite, audioSha256: sha256, audioName, audioBytes: audioBytes.length });
    const analysisEntry = { name: 'analysis/notes-and-chords.json', role: 'underlying_notes_and_chords', data: jsonBytes(analysis) };
    const entries = [
      { name: 'audio/' + audioName, role: 'original_audio_byte_for_byte', data: audioBytes },
      analysisEntry,
      { name: 'README.txt', role: 'honesty_and_scope', data: textBytes(packageReadme('lane 1 capture')) }
    ];
    const manifest = {
      schema: CAPTURE_SCHEMA, createdAt: iso(options.now),
      generatedBy: { application: 'Song Catcher', version: cleanText(options.appVersion, 40), suiteModuleAuthor: 'Vibe Computer Code' },
      privacy: 'LOCAL_ONLY__NO_NETWORK_OR_API', originalAudio: { path: 'audio/' + audioName, sha256, bytes: audioBytes.length, mime: cleanText(audio.mime, 100) },
      analysis, pendingAnalysis: Object.keys(analysis).filter((k) => analysis[k] && analysis[k].status === 'PENDING_ANALYSIS'),
      relatedTools: handoffs()
    };
    return finishPackage(manifest, entries, 'capture.json', sc, options.now);
  }

  function keySignature(lib, name) {
    if (!lib || typeof lib.keySignature !== 'function') throw new Error('Notation engine lacks spelling-aware key signatures; notation refused');
    const signature = lib.keySignature(name);
    if (!signature) throw new Error('Key signature is DO NOT KNOW for ' + name + '; notation refused');
    return { fifths: signature.fifths, minor: signature.minor === true };
  }

  function draftXml(xml, partName, provenance) {
    const note = 'DRAFT — human notation review required; accuracy DO NOT KNOW. Single-line scope, not a multipart full-score transcription. Rhythm rounded to sixteenth notes. Tempo/key provenance: ' + provenance + '.';
    let partLabels = 0, noteLabels = 0;
    const out = xml.replace(/<part-name>Melody<\/part-name>/, () => { partLabels++; return '<part-name>' + xmlEscape(partName) + '</part-name>'; })
      .replace(/<miscellaneous-field name="note">[\s\S]*?<\/miscellaneous-field>/, () => { noteLabels++; return '<miscellaneous-field name="note">' + xmlEscape(note) + '</miscellaneous-field>'; });
    if (partLabels !== 1 || noteLabels !== 1) throw new Error('MusicXML draft labeling failed; notation package refused');
    return out;
  }

  function clock(seconds) {
    const m = Math.floor(seconds / 60), s = (seconds - m * 60).toFixed(3).padStart(6, '0');
    return m + ':' + s;
  }

  function chordSheet(analysis) {
    const tempo = analysis.tempo, key = analysis.key, chords = analysis.chords;
    const lines = [analysis.idea.title || 'Song idea', 'DRAFT CHORD SHEET — HUMAN REVIEW REQUIRED; ACCURACY DO NOT KNOW', '',
      'Tempo: ' + (tempo.status === 'PENDING_ANALYSIS' ? 'PENDING_ANALYSIS — not guessed' : tempo.bpm + ' BPM, ' + tempo.beatsPerBar + ' beats/bar (' + tempo.source + (tempo.sourceDetail ? '; ' + tempo.sourceDetail : '') + ')'),
      'Key: ' + (key.status === 'PENDING_ANALYSIS' ? 'PENDING_ANALYSIS — not guessed' : key.name + ' (' + key.source + (key.sourceDetail ? '; ' + key.sourceDetail : '') + ')'),
      'Scope: single-line melody plus the chord rows below; not a multipart full-score transcription.',
      'Structure: PENDING_ANALYSIS — no verse/chorus sections were invented.', ''];
    if (!chords.segments.length) lines.push('Chords: PENDING_ANALYSIS — no local chord guess was made.', '');
    else {
      lines.push('Chord status: ' + chords.status + '; confirm by ear before performing.', 'Chord sequence (not a verified bar grid):',
        chords.segments.map((c) => c.chord).join(' '), '', 'Timed chord rows:');
      for (const c of chords.segments) lines.push(clock(c.start) + '–' + clock(c.end) + '  ' + c.chord + '  [' + c.source + ']');
      lines.push('');
    }
    lines.push('Playing directions: PENDING — Jason or the player must confirm tempo feel, chord choices and sections.',
      'Melody notation and MIDI are separate files in this package. Rhythm is rounded to sixteenth notes in MusicXML.',
      'Review: A human notation reader must check against the recording before this is called done.');
    return lines.join('\n') + '\n';
  }

  function notationPackage(options) {
    const { idea, sc, lib } = options;
    if (!lib || typeof lib.musicXML !== 'function' || typeof lib.parseKey !== 'function') throw new Error('Notation package needs the local SongLib notation engine');
    const suite = options.suite ? normalizeSuite({ suite: options.suite }, lib) : normalizeSuite(idea, lib), missing = [];
    if (suite.tempo.status === 'PENDING_ANALYSIS') missing.push('explicit tempo and beats per bar');
    else if (suite.tempo.source === 'DO_NOT_KNOW') missing.push('tempo provenance (DO_NOT_KNOW)');
    if (suite.key.status === 'PENDING_ANALYSIS') missing.push('explicit key');
    else if (suite.key.source === 'DO_NOT_KNOW') missing.push('key provenance (DO_NOT_KNOW)');
    if (missing.length) throw new PendingAnalysisError(missing);
    const notes = noteRows(idea, sc);
    if (!notes.length) throw new Error('Notation package needs at least one reviewed draft note; no notes were invented');
    const analysis = analysisData({ idea, sc, lib, suite, audioSha256: options.audioSha256, audioName: options.audioName, audioBytes: options.audioBytes });
    const title = safeTitle(idea.title), bpm = suite.tempo.bpm, beatsPerBar = suite.tempo.beatsPerBar;
    const provenance = 'tempo ' + suite.tempo.source + '; key ' + suite.key.source;
    const common = { bpm, beatsPerBar, key: suite.key.name, origin: suite.tempo.origin };
    const leadScore = lib.musicXML(notes, Object.assign({}, common, { title: title + ' — lead draft', chords: [] }));
    const lead = draftXml(leadScore.xml, 'Lead melody — DRAFT', provenance);
    const fullScore = lib.musicXML(notes, Object.assign({}, common, { title: title + ' — full single-line draft', chords: suite.chords }));
    const full = draftXml(fullScore.xml, 'Full single-line — DRAFT', provenance + '; chords ' + analysis.chords.status);
    const midi = sc.midiFile(notes, 0, options.program == null ? 25 : options.program,
      { bpm, title: title + ' — draft melody', keySignature: keySignature(lib, suite.key.name) });
    const entries = [
      { name: 'notation/chord-sheet.txt', role: 'plain_chord_sheet_for_jason', data: textBytes(chordSheet(analysis)) },
      { name: 'notation/lead.musicxml', role: 'lead_notation_draft', data: textBytes(lead) },
      { name: 'notation/full-single-line.musicxml', role: 'full_single_line_notation_draft_not_multipart_score', data: textBytes(full) },
      { name: 'notation/melody.mid', role: 'melody_only_midi_draft', data: midi },
      { name: 'analysis/notes-and-chords.json', role: 'underlying_notes_and_chords', data: jsonBytes(analysis) },
      { name: 'README.txt', role: 'honesty_and_scope', data: textBytes(packageReadme('lane 2 notation')) }
    ];
    const manifest = {
      schema: NOTATION_SCHEMA, createdAt: iso(options.now),
      generatedBy: { application: 'Song Catcher', version: cleanText(options.appVersion, 40), suiteModuleAuthor: 'Vibe Computer Code' },
      privacy: 'LOCAL_ONLY__NO_NETWORK_OR_API', sourceAudio: analysis.source_audio,
      tempo: suite.tempo, key: suite.key, chords: analysis.chords,
      outputs: {
        chordSheet: { path: 'notation/chord-sheet.txt', status: 'DRAFT__HUMAN_REVIEW_REQUIRED' },
        leadNotation: { path: 'notation/lead.musicxml', status: 'DRAFT__HUMAN_REVIEW_REQUIRED', scope: 'SINGLE_LINE_MELODY', scoreOriginSeconds: leadScore.scoreOriginSeconds },
        fullNotation: { path: 'notation/full-single-line.musicxml', status: 'DRAFT__HUMAN_REVIEW_REQUIRED', scope: 'SINGLE_LINE_PLUS_OPTIONAL_CHORDS__NOT_MULTIPART_SCORE', scoreOriginSeconds: fullScore.scoreOriginSeconds },
        midi: { path: 'notation/melody.mid', status: 'DRAFT__HUMAN_REVIEW_REQUIRED', scope: 'MELODY_ONLY', bpm, sourceOriginSeconds: 0 }
      },
      limitations: ['Accuracy DO NOT KNOW until listening and human notation review', 'MusicXML rhythm rounded to sixteenth notes',
        'No multipart transcription of a dense mix', 'Structure remains PENDING_ANALYSIS', 'MIDI contains melody only'],
      notationReview: analysis.notationReview, relatedTools: handoffs()
    };
    return finishPackage(manifest, entries, 'notation.json', sc, options.now);
  }

  return { CAPTURE_SCHEMA, NOTATION_SCHEMA, ANALYSIS_SCHEMA, PendingAnalysisError,
    normalizeSuite, validateSuite, analysisData, capturePackage, notationPackage, chordSheet, zipBlob,
    keySignature, safeFileName, safeTitle };
});
