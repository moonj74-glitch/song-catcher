/* Song Catcher — the song library: songs and arrangements, lyrics with chords (ChordPro), chords
   and capo, search, song-list import (CSV and Excel), setlists and their snapshots, key and
   harmonica suggestions, and comparing versions. Plain JavaScript with no dependencies; works in
   the browser (window.SongLib) and in Node (module.exports) so it can be tested.
   Nothing here ever rewrites lyrics: charts are stored exactly as typed and only read. */
(function (root) {
  'use strict';
  const L = {};
  const SC = root.SC || (typeof require === 'function' ? require('./detect.js') : null);
  const G = typeof globalThis !== 'undefined' ? globalThis : root;
  L.LIMITS = Object.freeze({ fileBytes: 1024 * 1024 * 1024, recordBytes: 192 * 1024 * 1024,
    binaryBytes: 128 * 1024 * 1024, elements: 10000, members: 32, depth: 64,
    textChars: 250000, arrayItems: 20000, diffCells: 2000000,
    zipBytes: 20 * 1024 * 1024, zipEntryBytes: 8 * 1024 * 1024, zipTotalBytes: 32 * 1024 * 1024,
    zipEntries: 2000, zipRatio: 200, sheetColumns: 256, sheetRows: 20000, sheetCells: 200000 });
  L.boundedRecord = function (value) {
    const todo = [[value,0]]; let nodes=0;
    while (todo.length) {
      const [v,depth]=todo.pop();
      if (++nodes>100000 || depth>L.LIMITS.depth) throw new Error('This record is too complex to import safely');
      if (typeof v==='string' && v.length>L.LIMITS.textChars) throw new Error('This text is too long to import safely');
      if (Array.isArray(v) && v.length>L.LIMITS.arrayItems) throw new Error('This record contains too many entries');
      if (v && typeof v==='object') for (const [k,x] of Object.entries(v)) {
        if (['__proto__','constructor','prototype'].includes(k)) throw new Error('Unsupported record field');
        todo.push([x,depth+1]);
      }
    }
    return value;
  };
  // Generated pitch frames are numeric derived data, not arbitrary nested records.
  L.boundedIdea = function (value) {
    if (!value || typeof value !== 'object') throw new Error('Recording details are missing');
    const {line, ...details} = value;
    L.boundedRecord(details);
    if (line != null) {
      if (!Array.isArray(line.m) || line.m.length > 200000 || !Number.isFinite(line.t0) || line.t0 < 0 ||
          !Number.isFinite(line.hop) || line.hop <= 0 || Object.keys(line).some(k => !['m','t0','hop'].includes(k)) ||
          line.m.some(v => v !== null && (!Number.isFinite(v) || v < 0 || v > 127))) {
        throw new Error('The recording pitch line is damaged or exceeds its supported length');
      }
    }
    return value;
  };
  L.validSnapshot = (s) => s == null || (!!s && typeof s==='object' && Array.isArray(s.items) && s.items.every(it =>
    it && typeof it.itemId==='string' && typeof it.songId==='string' && typeof it.title==='string' &&
    typeof it.text==='string' && Array.isArray(it.attachmentIds) && it.attachmentIds.every(id=>typeof id==='string') &&
    it.arrangement && typeof it.arrangement==='object' && !Array.isArray(it.arrangement)));
  L.previewType = function (f) {
    const b=new Uint8Array(f.buf || 0), has=(a)=>a.every((v,i)=>b[i]===v);
    if (has([137,80,78,71,13,10,26,10])) return 'image/png';
    if (has([255,216,255])) return 'image/jpeg';
    if (has([71,73,70,56,55,97]) || has([71,73,70,56,57,97])) return 'image/gif';
    if (has([82,73,70,70]) && b[8]===87 && b[9]===69 && b[10]===66 && b[11]===80) return 'image/webp';
    if (has([37,80,68,70,45])) return 'application/pdf';
    if (/\.(txt|cho|chordpro|chopro|crd|pro)$/i.test(f.name || '') || /^text\//.test(f.mime || '')) return 'text/plain';
    return 'application/octet-stream';
  };

  /* ---------- identity ---------- */
  // A permanent identity, independent of title or file name.
  L.newId = function (prefix) {
    let r = '';
    try { if (G.crypto && G.crypto.randomUUID) r = G.crypto.randomUUID(); } catch (e) { /* older browser */ }
    if (!r) r = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
    return prefix + '_' + r;
  };

  /* ---------- vocabulary ---------- */
  L.AUTHORSHIP = { original: 'Original', cowrite: 'Co-write', cover: 'Cover', unresolved: 'Not yet known' };
  L.READINESS = { idea: 'Idea', writing: 'Writing', learning: 'Learning', ready: 'Ready to perform', retired: 'Retired' };
  // How sure a value is: worked out by the app, suggested by it, brought in from a list, or
  // typed or confirmed by Jason. Suggestions and imports never count as confirmed by themselves.
  L.STATUS = { detected: 'detected by the app', suggested: 'suggested by the app', imported: 'from your song list', entered: 'entered by you', confirmed: 'confirmed by you' };
  L.TUNINGS = {
    standard: { label: 'Standard (E A D G B E)', strings: [40, 45, 50, 55, 59, 64] },
    halfDown: { label: 'Half step down (Eb Ab Db Gb Bb Eb)', strings: [39, 44, 49, 54, 58, 63] },
    dropD: { label: 'Drop D (D A D G B E)', strings: [38, 45, 50, 55, 59, 64] },
    dadgad: { label: 'DADGAD', strings: [38, 45, 50, 55, 57, 62] },
    openG: { label: 'Open G (D G D G B D)', strings: [38, 43, 50, 55, 59, 62] },
    openD: { label: 'Open D (D A D F# A D)', strings: [38, 45, 50, 54, 57, 62] },
  };
  L.DEFAULT_SONG_SEC = 210; // used for setlist estimates when a song's length is not known

  L.newArrangement = function (o) {
    return Object.assign({
      id: L.newId('arr'), name: 'Main', key: '', keyStatus: '', capo: 0, tuning: 'standard', tuningCustom: '',
      chordsAre: 'shapes', harmonicaKey: '', harmonicaPosition: '', harmonicaStatus: '', notes: '',
    }, o || {});
  };
  L.newSong = function (o) {
    const now = Date.now();
    const s = Object.assign({
      id: L.newId('song'), title: 'Untitled song', altTitles: [], authorship: 'unresolved',
      songwriters: [], artist: '', tags: [], readiness: 'idea',
      durationSec: null, durationStatus: '', tempo: null, tempoStatus: '',
      draft: '', draftUpdatedAt: 0, versions: [], performVersionId: null,
      arrangements: [], performArrangementId: null,
      recordingIds: [], attachmentIds: [], performAttachmentIds: [], history: [],
      spare: '', privateNotes: '', source: { kind: 'manual' },
      createdAt: now, updatedAt: now, schema: 1,
      exportRequestedAt: 0, exportRequestedKey: '', verifiedAt: 0, verifiedKey: '',
    }, o || {});
    return L.normalizeSong(s);
  };
  /* Fills in anything missing (records from older versions or other files), without changing
     what is there. Returns the same object. */
  L.normalizeSong = function (s) {
    const d = {
      altTitles: [], authorship: 'unresolved', songwriters: [], artist: '', tags: [], readiness: 'idea',
      durationSec: null, durationStatus: '', tempo: null, tempoStatus: '', draft: '', draftUpdatedAt: 0,
      versions: [], performVersionId: null, arrangements: [], performArrangementId: null, recordingIds: [],
      attachmentIds: [], performAttachmentIds: [], history: [], spare: '', privateNotes: '', source: { kind: 'manual' },
      exportRequestedAt: 0, exportRequestedKey: '', verifiedAt: 0, verifiedKey: '', schema: 1,
    };
    for (const k of Object.keys(d)) if (s[k] == null) s[k] = Array.isArray(d[k]) ? [] : (d[k] && typeof d[k] === 'object' ? Object.assign({}, d[k]) : d[k]);
    if (!L.AUTHORSHIP[s.authorship]) s.authorship = 'unresolved';
    if (!L.READINESS[s.readiness]) s.readiness = 'idea';
    s.songwriters = s.songwriters.map((w) => (typeof w === 'string' ? { name: w, status: 'entered' } : Object.assign({ status: 'entered' }, w)));
    s.arrangements = s.arrangements.map((a) => Object.assign(L.newArrangement({ id: a.id }), a));
    if (!s.arrangements.length) s.arrangements.push(L.newArrangement());
    if (!s.arrangements.some((a) => a.id === s.performArrangementId)) s.performArrangementId = s.arrangements[0].id;
    if (s.performVersionId && !s.versions.some((v) => v.id === s.performVersionId)) s.performVersionId = null;
    return s;
  };

  /* ---------- chords ---------- */
  const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const NAT = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const acc = (a) => (a === '#' || a === '♯' ? 1 : a === 'b' || a === '♭' ? -1 : 0);
  const QUALITY = /^(?:maj|min|dim|aug|sus|add|alt|no|omit|m|M|[0-9]|\(|\)|[#b♯♭]|\+|-|°|ø|o|\^|,)*$/;
  /* Reads a chord such as Am7, F#m7b5, Cmaj7, G/B, Dsus4 or C(add9). Returns null for anything
     that is not clearly a chord (a section name such as [Chorus], for example). */
  L.parseChord = function (c) {
    const m = /^([A-G])([#b♯♭]?)([^/\s]*)(?:\/([A-G])([#b♯♭]?))?$/.exec(String(c == null ? '' : c).trim());
    if (!m || !QUALITY.test(m[3])) return null;
    return { root: (NAT[m[1]] + acc(m[2]) + 12) % 12, rootName: m[1] + m[2], quality: m[3], bass: m[4] ? (NAT[m[4]] + acc(m[5]) + 12) % 12 : null, bassName: m[4] ? m[4] + m[5] : '' };
  };
  L.isChord = (c) => !!L.parseChord(c) || /^(N\.?C\.?|x|%|\/)$/i.test(String(c).trim());
  const FLAT_KEYS = ['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm', 'Abm'];
  // true for a flat key, false for a sharp one, null when there is no key (chords then get their usual names)
  L.prefersFlats = (key) => (String(key || '').trim() ? FLAT_KEYS.includes(String(key || '').replace(/\s*(major|maj)$/i, '').replace(/\s*minor$/i, 'm')) : null);
  const COMMON = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  /* Moves a chord by a number of half steps; anything that is not a chord is returned unchanged. */
  L.transposeChord = function (c, semis, flats) {
    const p = L.parseChord(c);
    if (!p || !semis) return c;
    const names = flats == null ? COMMON : flats ? FLAT : SHARP;
    const r = names[(p.root + semis + 120) % 12];
    return r + p.quality + (p.bass != null ? '/' + names[(p.bass + semis + 120) % 12] : '');
  };
  // Usual spelling of each key (as in key signatures).
  const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const MINOR_NAMES = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];
  /* Keys: "G", "Em", "F#m", "Bb", "G major", "E minor". The spelling given is kept. */
  L.parseKey = function (k) {
    const m = /^\s*([A-Ga-g])([#b♯♭]?)\s*([mM](?:in(?:or)?|aj(?:or)?)?|MIN(?:OR)?|MAJ(?:OR)?)?\s*$/.exec(String(k || ''));
    if (!m) return null;
    const q = m[3] || '', minor = q === 'm' || /^min/i.test(q), letter = m[1].toUpperCase();
    const root = (NAT[letter] + acc(m[2]) + 12) % 12;
    const name = m[2] ? letter + (acc(m[2]) > 0 ? '#' : 'b') + (minor ? 'm' : '') : (minor ? MINOR_NAMES : MAJOR_NAMES)[root];
    return { root, minor, name };
  };
  L.transposeKey = function (k, semis) {
    const p = L.parseKey(k);
    if (!p) return k;
    return (p.minor ? MINOR_NAMES : MAJOR_NAMES)[(p.root + semis + 120) % 12];
  };
  /* What the guitarist plays and hears for an arrangement. Charts are written either as the chord
     shapes played (usual with a capo) or as the sounding chords; with a capo the shapes are the
     sounding chords moved down by the capo. */
  L.arrangementView = function (a) {
    const capo = Math.max(0, Math.min(12, +a.capo || 0));
    const sounding = a.key || '';
    const shapesKey = sounding && capo ? L.transposeKey(sounding, -capo) : sounding;
    return { capo, sounding, shapesKey, shiftForShapes: a.chordsAre === 'sounding' ? -capo : 0, tuningLabel: a.tuning === 'custom' ? (a.tuningCustom || 'Custom tuning') : (L.TUNINGS[a.tuning] || L.TUNINGS.standard).label };
  };

  /* ---------- lyrics with chords (ChordPro) ---------- */
  const DIRECTIVE_ALIAS = {
    t: 'title', st: 'subtitle', c: 'comment', ci: 'comment', cb: 'comment', comment_italic: 'comment', comment_box: 'comment',
    soc: 'start_of_chorus', eoc: 'end_of_chorus', sov: 'start_of_verse', eov: 'end_of_verse', sob: 'start_of_bridge', eob: 'end_of_bridge',
    sot: 'start_of_tab', eot: 'end_of_tab', highlight: 'comment',
  };
  const META = ['title', 'subtitle', 'artist', 'composer', 'lyricist', 'key', 'capo', 'tempo', 'time', 'duration', 'album', 'year', 'copyright', 'sorttitle'];
  const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  /* Reads a chart into lines for display. Works for ChordPro ([G]chords inside the lyrics,
     {directives}) and for plain lyrics. A line that is only [Something] that is not a chord, such
     as [Chorus], is a section label. Blank lines (stanza breaks) are kept as they are. */
  /* About how many syllables a lyric line has (English spelling rules: vowel groups, a silent final e,
     -ed and -es that are or are not sounded, -le after a consonant, "going", "couldn't"). A writing aid
     for comparing lines, not a dictionary: it says "about", and a singer may stretch or squeeze words. */
  const SYL_WORDS = { every: 2, one: 1, wherever: 3, whenever: 3, however: 3, people: 2, fire: 1, hour: 1, our: 1, heaven: 2, poem: 2, lion: 2, quiet: 2, idea: 3, create: 2, created: 3, real: 1, being: 2, cruel: 2, science: 2, giant: 2, piano: 3, usual: 3, actual: 3, violin: 3, radio: 3, video: 3, rodeo: 3, maria: 3, gloria: 3, evening: 2, ohio: 3 };
  const SYL_PARTS = ['every', 'some', 'home', 'lone', 'love', 'life', 'time', 'where', 'there', 'here', 'fire', 'care', 'hope', 'stone', 'side', 'wide', 'house', 'horse', 'whole', 'white', 'more', 'base', 'name', 'wine', 'eye'];
  L.wordSyllables = function (word) {
    let w = String(word).toLowerCase().replace(/[’']/g, "'").replace(/[^a-z']/g, '');
    const nt = /[^aeiouy']n't$/.test(w); // couldn't, didn't, wasn't: the n't is a syllable of its own
    w = w.replace(/'/g, '');
    if (!w) return 0;
    if (SYL_WORDS[w]) return SYL_WORDS[w];
    // compounds whose first part ends in a silent e (lonesome, homeward, somebody, wherever)
    for (const p of SYL_PARTS) if (w.length >= p.length + 3 && w.startsWith(p) && /[aeiouy]/.test(w.slice(p.length))) return L.wordSyllables(p) + L.wordSyllables(w.slice(p.length)) + (nt ? 1 : 0);
    if (w.length <= 3) return Math.max(1, (w.match(/[aeiouy]+/g) || []).length) + (nt ? 1 : 0);
    w = w.replace(/([^aeiouy])e(ly|ness|ment|ful|less)$/, '$1$2'); // lonely, careful: a silent e inside
    let extra = 0;
    if (/[aeiouy]ings?$/.test(w)) extra++; // going, seeing, playing: the vowel runs into the i of -ing
    if (/yed$/.test(w)) w = w.slice(0, -2); // played, stayed
    else if (/[^aeiouytd]ed$/.test(w)) w = w.slice(0, -2); // loved, walked (but wanted, needed keep their -ed)
    else if (/[^aeiouyszxcglh]es$/.test(w)) w = w.slice(0, -2); // times, makes (but roses, places, changes, wishes keep it)
    else if (/[^aeiouy]le$/.test(w)) { /* table, little: the -le is sounded */ }
    else if (/[^aeiouy]e$/.test(w)) w = w.slice(0, -1); // home, love, whole: a silent e
    const groups = (w.match(/[aeiouy]+/g) || []).length;
    return Math.max(1, groups + extra) + (nt ? 1 : 0);
  };
  L.lineSyllables = function (text) {
    let n = 0;
    for (const w of String(text || '').split(/[\s\-–—/]+/)) n += /[a-z]/i.test(w) ? L.wordSyllables(w) : 0;
    return n;
  };

  L.parseChart = function (text) {
    const out = { meta: {}, lines: [] };
    let section = '';
    for (const line of String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n')) {
      const dm = /^\s*\{\s*([A-Za-z_]+)\s*(?:[:\s]\s*(.*?))?\s*\}\s*$/.exec(line);
      if (dm) {
        const name = DIRECTIVE_ALIAS[dm[1].toLowerCase()] || dm[1].toLowerCase(), val = dm[2] || '';
        if (name.startsWith('start_of_')) { section = name.slice(9); out.lines.push({ type: 'section', label: val || titleCase(section), kind: section }); continue; }
        if (name.startsWith('end_of_')) { out.lines.push({ type: 'sectionEnd', kind: section }); section = ''; continue; }
        if (name === 'comment') { out.lines.push({ type: 'comment', text: val }); continue; }
        if (META.includes(name)) { out.meta[name] = val; continue; }
        out.lines.push({ type: 'directive', name, text: val });
        continue;
      }
      if (/^\s*#/.test(line)) { out.lines.push({ type: 'remark', text: line }); continue; }
      if (!line.trim()) { out.lines.push({ type: 'blank' }); continue; }
      if (section === 'tab') { out.lines.push({ type: 'pre', text: line, kind: section }); continue; }
      const only = /^\s*\[([^\]]+)\]\s*:?\s*$/.exec(line);
      if (only && !L.isChord(only[1])) { out.lines.push({ type: 'section', label: only[1].trim(), kind: 'label' }); continue; }
      const chords = []; let lyric = '', last = 0, m;
      const re = /\[([^\]]*)\]/g;
      while ((m = re.exec(line))) { lyric += line.slice(last, m.index); chords.push({ pos: lyric.length, chord: m[1] }); last = re.lastIndex; }
      lyric += line.slice(last);
      out.lines.push({ type: 'lyric', text: lyric, chords, kind: section });
    }
    return out;
  };
  /* Just the words of a chart: for search and for a lyrics-only view. */
  L.lyricsOnly = function (text) {
    return L.parseChart(text).lines.filter((l) => l.type === 'lyric').map((l) => l.text).join('\n');
  };
  /* Splits a lyric line into pieces, each starting at a chord, so a chord can sit above its syllable.
     shift moves every chord by that many half steps (for capo shapes). */
  L.chunks = function (line, shift, flats) {
    const out = [];
    if (!line.chords.length) return [{ chord: '', text: line.text }];
    if (line.chords[0].pos > 0) out.push({ chord: '', text: line.text.slice(0, line.chords[0].pos) });
    line.chords.forEach((c, i) => {
      const end = i + 1 < line.chords.length ? line.chords[i + 1].pos : line.text.length;
      out.push({ chord: shift ? L.transposeChord(c.chord, shift, flats) : c.chord, text: line.text.slice(c.pos, end) });
    });
    return out;
  };
  /* Chord names written on their own line above the words ("chords over lyrics", as in most
     plain-text song sheets): converts to ChordPro so the chords stay anchored to their syllables.
     Returns the new text and how many chord lines were converted; the original is not touched. */
  L.isChordLine = function (line) {
    const toks = line.trim().split(/\s+/).filter(Boolean);
    return toks.length > 0 && toks.every((t) => L.isChord(t.replace(/^\(|\)$/g, '')) || /^[|:x\d]+$/.test(t)) && toks.some((t) => L.isChord(t.replace(/^\(|\)$/g, '')));
  };
  L.chordsOverLyricsToChordPro = function (text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const out = []; let converted = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!L.isChordLine(line)) { out.push(line); continue; }
      // Positions are columns on the page: a tab moves to the next multiple of 8, and an accent typed
      // as a separate mark takes no column of its own.
      const page = (t) => { let o = ''; for (const ch of String(t).normalize('NFC')) o += ch === '\t' ? ' '.repeat(8 - (o.length % 8)) : ch; return o; };
      const chords = []; const re = /\S+/g; let m;
      const cl = /\t/.test(line) ? page(line) : line;
      while ((m = re.exec(cl))) chords.push({ pos: m.index, chord: m[0] });
      const next = lines[i + 1] != null && (/\t/.test(lines[i + 1]) || /\t/.test(line) || lines[i + 1] !== lines[i + 1].normalize('NFC')) ? page(lines[i + 1]) : lines[i + 1];
      converted++;
      if (next != null && next.trim() && !L.isChordLine(next) && !/^\s*[[{#]/.test(next)) {
        let lyric = next; // insert from the right so earlier positions stay valid
        for (let k = chords.length - 1; k >= 0; k--) {
          const p = chords[k].pos;
          if (p > lyric.length) lyric = lyric.padEnd(p, ' '); // a chord past the end of the words
          lyric = lyric.slice(0, p) + '[' + chords[k].chord + ']' + lyric.slice(p);
        }
        out.push(lyric); i++;
      } else {
        out.push(chords.map((c) => '[' + c.chord + ']').join(' ')); // a line of chords alone (an intro)
      }
    }
    return { text: out.join('\n'), converted };
  };

  /* ---------- comparing versions ---------- */
  /* Line-by-line comparison: [{op: 'same'|'removed'|'added', text}]. */
  L.diffLines = function (a, b) {
    if(String(a || '').length>L.LIMITS.textChars || String(b || '').length>L.LIMITS.textChars) throw new Error('These versions are too long for line comparison. Both versions are still saved; compare smaller sections.');
    const A = String(a || '').replace(/\r\n?/g, '\n').split('\n'), B = String(b || '').replace(/\r\n?/g, '\n').split('\n');
    const n = A.length, m = B.length;
    if ((n+1)*(m+1)>L.LIMITS.diffCells) throw new Error('These versions are too long for line comparison. Both versions are still saved; compare smaller sections.');
    const T = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) T[i][j] = A[i] === B[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
    const out = []; let i = 0, j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { out.push({ op: 'same', text: A[i] }); i++; j++; }
      else if (T[i + 1][j] >= T[i][j + 1]) out.push({ op: 'removed', text: A[i++] });
      else out.push({ op: 'added', text: B[j++] });
    }
    while (i < n) out.push({ op: 'removed', text: A[i++] });
    while (j < m) out.push({ op: 'added', text: B[j++] });
    return out;
  };

  /* ---------- search ---------- */
  L.norm = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’'`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  /* Finds songs by title, other titles, a phrase from the lyrics, songwriter, artist or tag.
     Private notes are never searched. Returns [{song, where}] best first. */
  L.search = function (songs, query, filter) {
    const q = L.norm(query);
    filter = filter || {};
    const out = [];
    for (const s of songs) {
      if (filter.authorship && s.authorship !== filter.authorship) continue;
      if (filter.readiness && s.readiness !== filter.readiness) continue;
      if (filter.tag && !(s.tags || []).some((t) => L.norm(t) === L.norm(filter.tag))) continue;
      if (!q) { out.push({ song: s, score: 0, where: '' }); continue; }
      const t = L.norm(s.title);
      let score = 0, where = '';
      const hit = (sc, w) => { if (sc > score) { score = sc; where = w; } };
      if (t === q) hit(100, 'title');
      else if (t.startsWith(q)) hit(80, 'title');
      else if ((' ' + t + ' ').includes(' ' + q)) hit(65, 'title');
      else if (t.includes(q)) hit(55, 'title');
      for (const a of s.altTitles || []) if (L.norm(a).includes(q)) hit(50, 'other title');
      for (const w of s.songwriters || []) if (L.norm(w.name).includes(q)) hit(40, 'songwriter');
      if (L.norm(s.artist).includes(q)) hit(40, 'artist');
      for (const g of s.tags || []) if (L.norm(g).includes(q)) hit(35, 'tag');
      if (score < 30) {
        const words = L.norm(L.lyricsOnly(s.draft) + '\n' + (s.versions || []).map((v) => L.lyricsOnly(v.text)).join('\n'));
        if ((' ' + words + ' ').includes(' ' + q + ' ') || (q.length > 3 && words.includes(q))) hit(30, 'lyrics');
      }
      if (score) out.push({ song: s, score, where });
    }
    return out.sort((x, y) => y.score - x.score || String(x.song.title).localeCompare(String(y.song.title)));
  };

  /* ---------- reading song lists: CSV and Excel ---------- */
  /* The text of a song-list file, whatever Excel or another program saved it as. */
  L.decodeText = function (buf) {
    const b = new Uint8Array(buf);
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { return new TextDecoder('windows-1252').decode(b); }
  };
  /* CSV (or semicolon- or tab-separated) text into rows of cells. Handles quoted cells with commas,
     quotes and line breaks inside them. */
  L.parseCSV = function (text, delim) {
    text = String(text || '').replace(/^﻿/, '');
    if (!delim) {
      // The separator is the one that splits the most of the first lines into the same number of
      // columns (commas inside a tab-separated list of co-writers must not win).
      const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 8).map((l) => l.replace(/"[^"]*"/g, '""'));
      const score = (c) => {
        const n = lines.map((l) => l.split(c).length).filter((x) => x > 1), tally = {};
        let best = 0, mode = 0;
        for (const x of n) { tally[x] = (tally[x] || 0) + 1; if (tally[x] > best || (tally[x] === best && x > mode)) { best = tally[x]; mode = x; } }
        return best * 1000 + mode;
      };
      delim = [',', ';', '\t'].sort((a, b) => score(b) - score(a))[0];
    }
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"' && cell === '') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); row.n = rows.length + 1; rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); row.n = rows.length + 1; rows.push(row); }
    // Blank rows are dropped, but every row keeps its number as a spreadsheet shows it (row.n).
    return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  };

  // Excel (.xlsx) files are ZIP archives of XML. Read just what a song list needs, with the
  // browser's own decompression (no extra code to download).
  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  async function inflateRaw(bytes, limit) {
    if (typeof G.DecompressionStream !== 'function') throw new Error('This browser cannot open Excel files; save the list as CSV instead');
    const ds = new G.DecompressionStream('deflate-raw');
    const reader = new Blob([bytes]).stream().pipeThrough(ds).getReader();
    const chunks=[]; let size=0;
    try {
      for (;;) { const {done,value}=await reader.read(); if(done) break;
        size+=value.byteLength; if(size>limit) throw new Error('Excel expansion exceeds the safe import limit'); chunks.push(value);
      }
    } catch(e) { await reader.cancel().catch(()=>{}); throw e; }
    finally { reader.releaseLock(); }
    const out=new Uint8Array(size); let p=0; for(const c of chunks){out.set(c,p);p+=c.length;} return out;
  }
  L.readZip = async function (buf) {
    const b = new Uint8Array(buf);
    if (b.length>L.LIMITS.zipBytes) throw new Error('Excel files must be under 20 MB');
    let e = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(b, i) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('not a ZIP or Excel file');
    const count = u16(b, e + 10); let p = u32(b, e + 16);
    if(count>L.LIMITS.zipEntries) throw new Error('Too many entries in this Excel file');
    const files = Object.create(null); let expanded=0;
    for (let k = 0; k < count; k++) {
      if (p+46>b.length || u32(b, p) !== 0x02014b50) throw new Error('damaged ZIP directory');
      const method = u16(b, p + 10), csize = u32(b, p + 20), nlen = u16(b, p + 28), xlen = u16(b, p + 30), clen = u16(b, p + 32), off = u32(b, p + 42);
      const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nlen));
      const usize=u32(b,p+24);
      if (p+46+nlen+xlen+clen>b.length || files[name] || usize>L.LIMITS.zipEntryBytes || usize>Math.max(1,csize)*L.LIMITS.zipRatio) throw new Error('Excel entry exceeds the safe import limit');
      files[name] = { method, csize, off, usize };
      p += 46 + nlen + xlen + clen;
    }
    return {
      names: Object.keys(files),
      read: async (name) => {
        const f = files[name];
        if (!f) return null;
        if (f.off+30>b.length || u32(b,f.off)!==0x04034b50) throw new Error('damaged ZIP member');
        const start = f.off + 30 + u16(b, f.off + 26) + u16(b, f.off + 28);
        if(start+f.csize>b.length) throw new Error('incomplete ZIP member');
        const data = b.subarray(start, start + f.csize);
        const limit=Math.min(L.LIMITS.zipEntryBytes,L.LIMITS.zipTotalBytes-expanded,Math.max(1,f.csize)*L.LIMITS.zipRatio);
        const raw = f.method === 0 ? data : f.method === 8 ? await inflateRaw(data,limit) : null;
        if (!raw) throw new Error('unsupported compression in ' + name);
        if(raw.length>limit || raw.length!==f.usize) throw new Error('Excel member size is invalid or too large');
        expanded+=raw.length;
        return new TextDecoder().decode(raw);
      },
    };
  };
  const unXml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1));
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()];
  });
  const colIndex = (ref) => { if(!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(ref)) throw new Error('Invalid Excel cell reference');
    const letters=ref.match(/^[A-Z]+/)[0], row=+ref.slice(letters.length); let n=0;
    for(const ch of letters) n=n*26+ch.charCodeAt(0)-64;
    if(n>16384 || row>1048576 || n>L.LIMITS.sheetColumns) throw new Error('Excel cell is outside the supported song-list columns'); return n-1; };
  /* Returns [{name, rows}] for every worksheet. Number cells come back as numbers, so Excel times
     (fractions of a day) can be recognised later. */
  L.readXlsx = async function (buf) {
    const z = await L.readZip(buf);
    const wb = await z.read('xl/workbook.xml');
    if (!wb) throw new Error('not an Excel workbook');
    const rels = (await z.read('xl/_rels/workbook.xml.rels')) || '';
    const relTarget = {};
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = /Id="([^"]+)"/.exec(m[0]), tg = /Target="([^"]+)"/.exec(m[0]);
      if (id && tg) relTarget[id[1]] = tg[1].replace(/^\/?xl\//, '').replace(/^\//, '');
    }
    const shared = [];
    const ss = await z.read('xl/sharedStrings.xml');
    if (ss) for (const si of ss.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(unXml([...si[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
    const sheets = []; let totalCells=0,totalRows=0;
    for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
      if(sheets.length>=32) throw new Error('Too many worksheets in this song list');
      const name = unXml((/name="([^"]*)"/.exec(m[0]) || [])[1] || 'Sheet');
      const rid = (/r:id="([^"]+)"/.exec(m[0]) || /\bid="([^"]+)"/.exec(m[0]) || [])[1];
      const path = 'xl/' + (relTarget[rid] || ('worksheets/sheet' + (sheets.length + 1) + '.xml'));
      const xml = await z.read(path);
      const rows = [];
      if (xml) {
        for (const r of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g)) {
          if(++totalRows>L.LIMITS.sheetRows) throw new Error('Too many rows in this song list');
          const row = [];
          const rn = +((/\br="(\d+)"/.exec(r[1] || r[3] || '') || [])[1]) || 0;
          if(rn>1048576) throw new Error('Invalid Excel row');
          if (rn) row.n = rn; // the row number Excel shows
          for (const c of (r[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            const attrs = c[1], body = c[2] || '';
            const ref = (/r="([^"]*)"/.exec(attrs) || [])[1];
            if(++totalCells>L.LIMITS.sheetCells) throw new Error('Too many cells in this song list');
            const column=ref != null ? colIndex(ref) : row.length;
            if(column>=L.LIMITS.sheetColumns) throw new Error('Too many columns in this song list');
            const t = (/t="([^"]+)"/.exec(attrs) || [])[1] || 'n';
            const v = (/<v>([\s\S]*?)<\/v>/.exec(body) || [])[1];
            let val = '';
            if (t === 's') val = shared[+v] != null ? shared[+v] : '';
            else if (t === 'inlineStr') val = unXml([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
            else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
            else if (t === 'str' || t === 'e') val = v != null ? unXml(v) : '';
            else val = v != null && v !== '' ? +v : '';
            row[column] = val;
          }
          for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
          rows.push(row);
        }
      }
      sheets.push({ name, rows: rows.filter((r) => r.some((c) => String(c).trim() !== '')) });
    }
    return sheets;
  };

  /* ---------- importing a song list ---------- */
  L.IMPORT_FIELDS = {
    title: 'Title', altTitles: 'Other titles', artist: 'Recording artist', songwriters: 'Songwriters', authorship: 'Original / cover',
    key: 'Key', capo: 'Capo', tuning: 'Tuning', tempo: 'Tempo', duration: 'Length', tags: 'Tags', readiness: 'Readiness',
    harmonica: 'Harmonica', notes: 'Notes', year: 'Year written',
  };
  const SYN = {
    title: ['title', 'song', 'song title', 'song name', 'name', 'track', 'track title'],
    altTitles: ['aka', 'also known as', 'alternate title', 'alternate titles', 'alt title', 'other titles', 'other title'],
    artist: ['artist', 'performer', 'recording artist', 'recorded by', 'band', 'performed by', 'original artist'],
    songwriters: ['writer', 'writers', 'songwriter', 'songwriters', 'composer', 'composers', 'author', 'authors', 'written by', 'lyricist', 'lyricists', 'words and music'],
    authorship: ['original', 'original?', 'type', 'original/cover', 'original or cover', 'cover', 'cover?', 'orig/cover', 'own song', 'mine?'],
    key: ['key', 'song key', 'keys'],
    capo: ['capo', 'capo fret'],
    tuning: ['tuning', 'guitar tuning'],
    tempo: ['tempo', 'bpm', 'tempo bpm'],
    duration: ['duration', 'length', 'time', 'running time', 'runtime', 'length mm ss'],
    tags: ['tags', 'tag', 'genre', 'genres', 'style', 'category', 'categories', 'mood', 'theme', 'themes'],
    readiness: ['status', 'ready', 'readiness', 'learned', 'performance ready', 'ready?'],
    harmonica: ['harmonica', 'harp', 'harp key', 'harmonica key'],
    notes: ['notes', 'note', 'comments', 'comment', 'remarks'],
    year: ['year', 'year written', 'written', 'date written'],
  };
  L.guessField = function (header) {
    const h = L.norm(header);
    if (!h) return '';
    for (const [f, list] of Object.entries(SYN)) if (list.some((x) => L.norm(x) === h)) return f;
    for (const [f, list] of Object.entries(SYN)) if (list.some((x) => L.norm(x).length > 3 && h.includes(L.norm(x)))) return f;
    return '';
  };
  /* The header row is the one (among the first ten) whose cells look most like column names.
     Returns -1 if none do: then the first column is taken to be the title. */
  L.findHeaderRow = function (rows) {
    let best = -1, bestN = 0;
    rows.slice(0, 10).forEach((r, i) => {
      const n = r.filter((c) => typeof c === 'string' && L.guessField(c)).length;
      if (n > bestN && r.some((c) => typeof c === 'string' && L.guessField(c) === 'title')) { best = i; bestN = n; }
    });
    return best;
  };
  const splitList = (s) => String(s).split(/\s*(?:;|,|\/|&|\band\b|\+)\s*/i).map((x) => x.trim()).filter(Boolean);
  /* Reads a length: "3:45", "1:02:30", "3m 45s", "225s", or an Excel time (a fraction of a day). */
  L.parseDuration = function (v) {
    if (v === '' || v == null) return { value: null };
    if (typeof v === 'number') {
      if (!(v > 0 && v < 1)) return { value: null, issue: `length "${v}" is a bare number (seconds or minutes?)` };
      const secs = Math.round(v * 86400);
      // Typing 3:45 into Excel or Google Sheets stores 3 hours 45 minutes. A song is not an hour
      // long, so a whole number of minutes from one hour up is read as minutes:seconds, and said so.
      if (secs >= 3600 && secs % 60 === 0) {
        const m = secs / 3600 | 0, sec = (secs % 3600) / 60;
        return { value: m * 60 + sec, note: `length stored by the spreadsheet as ${m}:${String(sec).padStart(2, '0')}:00 (hours) was read as ${m}:${String(sec).padStart(2, '0')} (minutes:seconds)` };
      }
      return { value: secs, note: 'Excel time' };
    }
    const s = String(v).trim();
    let m;
    if ((m = /^(\d+):([0-5]\d)$/.exec(s))) return { value: +m[1] * 60 + +m[2] };
    if ((m = /^(\d+):([0-5]\d):([0-5]\d)$/.exec(s))) return { value: +m[1] * 3600 + +m[2] * 60 + +m[3] };
    if ((m = /^(?:(\d+)\s*m(?:in)?)?\s*(?:(\d+)\s*s(?:ec)?)?$/i.exec(s)) && (m[1] || m[2])) return { value: (+m[1] || 0) * 60 + (+m[2] || 0) };
    return { value: null, issue: `length "${s}" not understood` };
  };
  /* Reads one row of a song list into song fields, keeping every original value. Anything not
     clearly understood is left empty and listed as an issue: nothing is guessed silently. */
  L.readImportRow = function (row, mapping, headers) {
    const raw = {}, f = {}, issues = [], notes = [];
    mapping.forEach((field, i) => {
      const v = row[i] == null ? '' : row[i];
      raw[headers[i] || ('Column ' + (i + 1))] = v;
      if (!field || String(v).trim() === '') return;
      const s = String(v).trim();
      switch (field) {
        case 'title': f.title = s; break;
        case 'altTitles': f.altTitles = splitList(s.replace(/\//g, ';')); break;
        case 'artist': f.artist = s; break;
        case 'songwriters': f.songwriters = splitList(s).map((name) => ({ name, status: 'imported' })); break;
        case 'authorship': {
          const h = L.norm(headers[i]), x = L.norm(s);
          let a = '';
          if (/co ?writ|with /.test(x)) a = 'cowrite';
          else if (/^(original|orig|mine|own|self|jason)/.test(x)) a = 'original';
          else if (/^cover/.test(x)) a = 'cover';
          else if (/^(y|yes|x|true|1)$/.test(x)) a = h.includes('cover') ? 'cover' : h.includes('original') || h.includes('own') || h.includes('mine') ? 'original' : '';
          else if (/^(n|no|false|0)$/.test(x)) a = h.includes('cover') ? 'original' : h.includes('original') || h.includes('own') || h.includes('mine') ? 'cover' : '';
          if (a) f.authorship = a; else issues.push(`original/cover value "${s}" not understood (left as not yet known)`);
          break;
        }
        case 'key': { const k = L.parseKey(s.replace(/\s+major$/i, '')); if (k) f.key = k.name; else issues.push(`key "${s}" not understood`); break; }
        case 'capo': { const m = /^(?:capo\s*)?(\d{1,2})(?:st|nd|rd|th)?(?:\s*fret)?$/i.exec(s); if (m && +m[1] <= 12) f.capo = +m[1]; else if (/^(no|none|0|-)$/i.test(s)) f.capo = 0; else issues.push(`capo "${s}" not understood`); break; }
        case 'tuning': {
          const x = L.norm(s);
          const map = { standard: 'standard', 'std': 'standard', 'e standard': 'standard', 'drop d': 'dropD', dadgad: 'dadgad', 'open g': 'openG', 'open d': 'openD', 'half step down': 'halfDown', 'eb': 'halfDown', 'eb standard': 'halfDown' };
          if (map[x]) f.tuning = map[x]; else { f.tuning = 'custom'; f.tuningCustom = s; }
          break;
        }
        case 'tempo': { const n = parseFloat(s); if (/free|rubato|loose/i.test(s)) f.tempo = 'free'; else if (n >= 30 && n <= 300) f.tempo = Math.round(n); else issues.push(`tempo "${s}" not understood`); break; }
        case 'duration': { const d = L.parseDuration(v); if (d.value) f.durationSec = d.value; if (d.issue) issues.push(d.issue); if (d.note && d.note !== 'Excel time') notes.push(d.note); break; }
        case 'tags': f.tags = splitList(s.replace(/\//g, ';')); break;
        case 'readiness': {
          const x = L.norm(s);
          const r = /^(ready|yes|y|x|true|performance ready|gig ready|done)$/.test(x) ? 'ready' : /learn|work|progress|practic/.test(x) ? 'learning' : /^idea/.test(x) ? 'idea' : /writ|draft/.test(x) ? 'writing' : /retir|drop|old|no longer/.test(x) ? 'retired' : '';
          if (r) f.readiness = r; else issues.push(`readiness "${s}" not understood`);
          break;
        }
        case 'harmonica': {
          const m = /^([A-G][#b]?m?)(?:\s*harp)?\s*(?:\(?\s*(\d+)(?:st|nd|rd|th)?\s*(?:pos(?:ition)?)?\s*\)?)?$/i.exec(s);
          if (m) { f.harmonicaKey = m[1]; if (m[2]) f.harmonicaPosition = m[2]; } else issues.push(`harmonica "${s}" not understood`);
          break;
        }
        case 'notes': f.notes = s; break;
        case 'year': f.year = s; break;
      }
    });
    return { raw, fields: f, issues, notes };
  };
  const writerNames = (s) => (s.songwriters || []).map((w) => L.norm(w.name || w)).filter(Boolean).sort();
  L.importKey = (fields) => JSON.stringify([L.norm(fields.title), L.norm(fields.artist), writerNames(fields)]);
  const rawRowKey = (raw) => JSON.stringify(Object.keys(raw || {}).sort().map((k) => [k, raw[k]]));
  const matchingCredits = (a, b) => {
    const aa = L.norm(a.artist), ba = L.norm(b.artist), aw = writerNames(a), bw = writerNames(b);
    if (aa && ba && aa !== ba) return false;
    if (aw.length && bw.length && JSON.stringify(aw) !== JSON.stringify(bw)) return false;
    // A title alone cannot establish that two compositions are the same.
    return !!((aa && ba) || (aw.length && bw.length));
  };
  /* Plans an import without changing anything: what each row would become, which rows repeat
     inside the file, which songs are already in the library, and what was not understood.
     Default actions never overwrite: songs already here are skipped unless chosen otherwise. */
  L.planImport = function (rows, opts) {
    opts = opts || {};
    const headerRow = opts.headerRow != null ? opts.headerRow : L.findHeaderRow(rows);
    const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
    const headers = headerRow >= 0 ? rows[headerRow].map((h) => String(h).trim()) : Array.from({ length: width }, (_, i) => 'Column ' + (i + 1));
    const mapping = opts.mapping || (headerRow >= 0 ? headers.map(L.guessField) : headers.map((_, i) => (i === 0 ? 'title' : '')));
    const existing = opts.songs || [];
    const byKey = new Map(), byTitle = new Map(), byRaw = new Map();
    for (const s of existing) {
      if (s.source && s.source.importKey) byKey.set(s.source.importKey, s);
      for (const src of [s.source, ...(s.imports || [])]) if (src && src.raw) byRaw.set(rawRowKey(src.raw), s);
      const t = L.norm(s.title); if (!byTitle.has(t)) byTitle.set(t, []); byTitle.get(t).push(s);
    }
    const seen = new Map(), items = [];
    rows.forEach((row, i) => {
      if (i <= headerRow) return;
      const r = L.readImportRow(row, mapping, headers);
      const item = { row: row.n || i + 1, raw: r.raw, fields: r.fields, issues: r.issues, notes: r.notes, status: 'new', action: 'add', match: null };
      if (!r.fields.title) { item.status = 'no title'; item.action = 'skip'; items.push(item); return; }
      const key = L.importKey(r.fields);
      item.key = key;
      if (seen.has(key)) { item.status = 'repeated in this file'; item.action = 'skip'; item.firstRow = seen.get(key); items.push(item); return; }
      seen.set(key, item.row);
      const sameTitle = byTitle.get(L.norm(r.fields.title)) || [];
      const match = byRaw.get(rawRowKey(r.raw)) || byKey.get(key) || sameTitle.find((s) => matchingCredits(s, r.fields));
      if (match) { item.status = 'already in your library'; item.action = 'skip'; item.match = match.id; item.differences = L.importDifferences(match, r.fields); }
      else if (sameTitle.length) item.note = 'A song with this title is already here, but its credits differ or are incomplete. Kept separate; review before importing.';
      items.push(item);
    });
    const counts = {};
    for (const it of items) counts[it.status] = (counts[it.status] || 0) + 1;
    return { headerRow, headers, mapping, items, counts, issues: items.reduce((n, it) => n + it.issues.length, 0) };
  };
  const fieldValue = (song, f) => {
    const a = song.arrangements && song.arrangements[0];
    switch (f) {
      case 'key': return a && a.key; case 'capo': return a && a.capo; case 'tuning': return a && a.tuning;
      case 'harmonicaKey': return a && a.harmonicaKey; case 'songwriters': return (song.songwriters || []).map((w) => w.name).join(', ');
      case 'tags': return (song.tags || []).join(', '); case 'altTitles': return (song.altTitles || []).join(', ');
      default: return song[f];
    }
  };
  L.importDifferences = function (song, fields) {
    const out = [];
    for (const [f, v] of Object.entries(fields)) {
      if (['title', 'notes', 'year', 'tuningCustom', 'harmonicaPosition'].includes(f)) continue;
      const have = fieldValue(song, f), want = Array.isArray(v) ? v.map((x) => (x && x.name) || x).join(', ') : v;
      if (have !== undefined && have !== null && have !== '' && !(f === 'authorship' && have === 'unresolved') && String(have) !== String(want)) out.push({ field: f, have, file: want });
    }
    return out;
  };
  /* Makes the song for an import row ("add"), or fills only the empty fields of an existing song
     ("fill"). Never replaces something already filled in. Returns the song and what was filled. */
  L.applyImport = function (item, song, ctx) {
    const f = item.fields, filled = [], now = ctx.now || Date.now();
    const src = { kind: 'import', fileName: ctx.fileName, sheet: ctx.sheet || '', row: item.row, raw: item.raw, importKey: item.key, importedAt: now };
    const isNew = !song;
    if (isNew) song = L.newSong({ title: f.title, source: src, createdAt: now });
    else { song.imports = song.imports || []; song.imports.push(src); }
    const a = song.arrangements[0];
    const empty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);
    // A new song takes everything; an existing one only gets what is empty. Values that always
    // exist (capo 0, standard tuning, readiness) count as filled in, so they are never replaced.
    const set = (obj, key, val, label, isEmpty) => {
      if (empty(val)) return false;
      if (!isNew && !(isEmpty || empty)(obj[key])) return false;
      obj[key] = val; filled.push(label); return true;
    };
    set(song, 'altTitles', f.altTitles, 'other titles');
    set(song, 'artist', f.artist, 'artist');
    set(song, 'songwriters', f.songwriters, 'songwriters');
    set(song, 'authorship', f.authorship, 'original/cover', (v) => empty(v) || v === 'unresolved');
    set(song, 'tags', f.tags, 'tags');
    if (isNew) set(song, 'readiness', f.readiness, 'readiness');
    if (set(song, 'durationSec', f.durationSec, 'length')) song.durationStatus = 'imported';
    if (set(song, 'tempo', f.tempo, 'tempo')) song.tempoStatus = 'imported';
    if (set(a, 'key', f.key, 'key')) a.keyStatus = 'imported';
    if (isNew) { set(a, 'capo', f.capo, 'capo'); set(a, 'tuning', f.tuning, 'tuning'); set(a, 'tuningCustom', f.tuningCustom, 'tuning'); }
    if (set(a, 'harmonicaKey', f.harmonicaKey, 'harmonica')) { a.harmonicaPosition = f.harmonicaPosition || ''; a.harmonicaStatus = 'imported'; }
    if (f.notes || f.year) {
      const add = [f.year ? 'Year written (from song list): ' + f.year : '', f.notes ? 'Notes (from song list): ' + f.notes : ''].filter(Boolean).join('\n');
      if (!String(song.privateNotes || '').includes(add)) { song.privateNotes = (song.privateNotes ? song.privateNotes + '\n' : '') + add; filled.push('notes'); }
    }
    song.history.push({ id: L.newId('h'), at: now, kind: 'import', text: `${isNew ? 'Added' : 'Filled in ' + (filled.join(', ') || 'nothing')} from ${ctx.fileName}, row ${item.row}` });
    song.updatedAt = now;
    return { song, filled };
  };

  /* ---------- setlists ---------- */
  L.newSetlist = function (o) {
    const now = Date.now();
    return Object.assign({ id: L.newId('set'), name: 'New setlist', date: '', venue: '', notes: '', gapSec: 20, items: [], snapshot: null, createdAt: now, updatedAt: now }, o || {});
  };
  L.newSetItem = (songId, arrangementId) => ({ id: L.newId('item'), songId, arrangementId: arrangementId || null, introSec: 0, note: '' });
  /* Estimated length: each song's length (or a typical length when not known), plus its
     introduction, plus the pause between songs. */
  L.setlistDuration = function (setlist, songsById) {
    let total = 0, estimated = 0, intros = 0;
    const items = setlist.items || [];
    items.forEach((it) => {
      const s = songsById[it.songId];
      const snap = L.validSnapshot(setlist.snapshot) && setlist.snapshot && setlist.snapshot.items.find((x) => x.itemId === it.id);
      const d = (snap && snap.durationSec) || (s && s.durationSec);
      if (d) total += d; else { total += L.DEFAULT_SONG_SEC; estimated++; }
      intros += +it.introSec || 0;
    });
    const gaps = Math.max(0, items.length - 1) * (+setlist.gapSec || 0);
    return { total: total + intros + gaps, songs: items.length, estimated, intros, gaps };
  };
  L.performanceVersion = function (song) {
    const v = song.versions.find((x) => x.id === song.performVersionId);
    return v || null;
  };
  /* Freezes what will be read on stage, so later writing cannot silently change a show: the chosen
     performance version of each song, its arrangement and its performance attachments. A song with
     no performance version chosen gets its writing draft as it is now (named in notes), so the
     stage is never blank for a song whose words exist; a song with nothing to show is a problem. */
  L.snapshotSetlist = function (setlist, songsById, now) {
    const items = [], problems = [], notes = [];
    for (const it of setlist.items) {
      const s = songsById[it.songId];
      if (!s) { problems.push({ itemId: it.id, text: 'a song in this setlist is no longer in the library' }); continue; }
      const v = L.performanceVersion(s);
      const arr = s.arrangements.find((a) => a.id === (it.arrangementId || s.performArrangementId)) || s.arrangements[0];
      const draft = !v && String(s.draft || '').trim() ? s.draft : '';
      if (!v && !draft && !(s.performAttachmentIds || []).length) problems.push({ itemId: it.id, songId: s.id, text: `“${s.title}” has nothing to show: no performance version, no words and no stage attachment` });
      else if (!v) notes.push({ itemId: it.id, songId: s.id, text: `“${s.title}” has no performance version chosen, so ${draft ? 'its writing draft as it is now' : 'only its stage attachment'} is in the show` });
      items.push({
        itemId: it.id, songId: s.id, title: s.title, artist: s.artist, text: v ? v.text : draft, versionId: v ? v.id : null, versionLabel: v ? v.label : '', draftUsed: !!draft,
        arrangement: JSON.parse(JSON.stringify(arr)), attachmentIds: (s.performAttachmentIds || []).slice(), durationSec: s.durationSec || null, tempo: s.tempo,
      });
    }
    return { snapshot: { takenAt: now || Date.now(), items }, problems, notes };
  };
  /* Has the song changed (its performance version or arrangement) since the snapshot was taken? */
  L.snapshotChanged = function (snapItem, song, arrangementId) {
    if (!song) return true;
    const v = L.performanceVersion(song);
    const arr = song.arrangements.find((a) => a.id === (arrangementId || song.performArrangementId)) || song.arrangements[0];
    return (v ? v.id : null) !== snapItem.versionId || (snapItem.draftUsed && !v && song.draft !== snapItem.text) || JSON.stringify(arr) !== JSON.stringify(snapItem.arrangement) ||
      JSON.stringify(song.performAttachmentIds || []) !== JSON.stringify(snapItem.attachmentIds || []) || song.title !== snapItem.title;
  };

  /* ---------- reading large Song Catcher files ---------- */
  /* Finds where things are in a JSON file too large to hold comfortably as one piece of text (a
     phone can close a page that grows too big): the byte range of each top-level member's name and
     value and, for members whose value is a list, of each element. Feed it the file's bytes in
     order, a few megabytes at a time. It does not check the JSON fully: each piece is parsed on
     its own afterwards, which does. end() throws if the file is not one complete JSON object.
     (Bytes are scanned as they are: in UTF-8 no byte of a multi-byte character can be mistaken for
     a quote, bracket, brace or comma.) */
  const WS = new Set([0x20, 0x09, 0x0a, 0x0d]);
  L.JsonLayout = class {
    constructor() {
      this.pos = 0; this.depth = 0; this.state = 'start'; this.inStr = false; this.esc = false; this.strRole = '';
      this.members = []; this.m = null; this.kStart = -1; this.el = -1; this.last = -1;
      this.elements = 0;
    }
    fail(why) { throw new Error(why + ' (at byte ' + this.pos + ')'); }
    feed(u) {
      let i = 0, bs = -2, qc = -2; // next backslash / quote, found once and reused until passed
      const n = u.length;
      if(this.pos+n>L.LIMITS.fileBytes) this.fail('Backup exceeds the 1 GB safety limit');
      while (i < n) {
        const p = this.pos + i;
        if (this.inStr) {
          if (this.esc) { this.esc = false; i++; continue; }
          // jump to the next quote or backslash (a recording's text has neither until its end)
          if (qc < i && qc !== -1) qc = u.indexOf(0x22, i);
          const q = qc;
          if (bs < i && bs !== -1) bs = u.indexOf(0x5c, i);
          if (bs !== -1 && (q === -1 || bs < q)) { this.esc = true; i = bs + 1; continue; }
          if ((q===-1 ? this.pos+n : this.pos+q)-(this.strRole==='key' ? this.kStart : (this.el>=0 ? this.el : this.m.start)) > (this.strRole==='key' ? 512 : L.LIMITS.recordBytes)) this.fail('Backup record is too large');
          if (q === -1) { i = n; break; }
          i = q; this.inStr = false; this.last = this.pos + q;
          if (this.strRole === 'key') { this.kEnd = this.pos + q + 1; this.state = 'colon'; }
          else if (this.strRole === 'value') { this.m.end = this.pos + q + 1; this.state = 'after'; }
          i++; continue;
        }
        const b = u[i];
        if (WS.has(b) || (this.state === 'start' && p < 3 && (b === 0xef || b === 0xbb || b === 0xbf))) { i++; continue; } // spaces, or a byte-order mark
        if (this.depth >= 2) this.inside(b, p);
        else this.top(b, p);
        this.last = p;
        i++;
      }
      this.pos += n;
    }
    // inside a member's value (a list or an object)
    inside(b, p) {
      const m = this.m, listLevel = this.depth === 2 && m.array;
      if (this.el>=0 && p-this.el>L.LIMITS.recordBytes) this.fail('Backup record is too large');
      if (listLevel && b === 0x2c) { this.addElement(this.el === -1 ? [p,p] : [this.el,this.last+1]); this.el = -1; return; }
      if (b === 0x7d || b === 0x5d) {
        if (listLevel) { if (b !== 0x5d) this.fail('mismatched brackets'); if (this.el !== -1) this.addElement([this.el,this.last+1]); this.el = -1; }
        if (--this.depth === 1) { m.end = p + 1; this.state = 'after'; }
        return;
      }
      if (listLevel && this.el === -1) this.el = p;
      if (b === 0x22) { this.inStr = true; this.strRole = 'inner'; }
      else if (b === 0x7b || b === 0x5b) { if(++this.depth>L.LIMITS.depth) this.fail('Backup nesting is too deep'); }
    }
    addElement(range) { if(++this.elements>L.LIMITS.elements) this.fail('Backup contains too many records'); this.m.elements.push(range); }
    // the top-level object: names, colons, values, commas
    top(b, p) {
      switch (this.state) {
        case 'start': if (b !== 0x7b) this.fail('not a JSON object'); this.depth = 1; this.state = 'key'; return;
        case 'key':
          if (b === 0x7d && !this.members.length) { this.depth = 0; this.state = 'done'; return; }
          if (b !== 0x22) this.fail('a name was expected');
          this.kStart = p; this.inStr = true; this.strRole = 'key'; return;
        case 'colon': if (b !== 0x3a) this.fail('a colon was expected'); this.state = 'value'; return;
        case 'value':
          this.m = { kStart: this.kStart, kEnd: this.kEnd, start: p, end: -1, array: b === 0x5b, elements: b === 0x5b ? [] : null };
          this.members.push(this.m);
          if(this.members.length>L.LIMITS.members) this.fail('Backup contains too many top-level fields');
          if (b === 0x5b || b === 0x7b) { this.depth = 2; this.el = -1; this.state = 'inside'; }
          else if (b === 0x22) { this.inStr = true; this.strRole = 'value'; }
          else this.state = 'scalar';
          return;
        case 'scalar':
          if (b === 0x2c || b === 0x7d) { this.m.end = this.last + 1; this.state = 'after'; this.top(b, p); }
          return;
        case 'after':
          if (b === 0x2c) { this.state = 'key'; return; }
          if (b === 0x7d) { this.depth = 0; this.state = 'done'; return; }
          this.fail('a comma was expected');
          return;
        default: this.fail('extra data after the end');
      }
    }
    end() {
      if (this.state !== 'done' || this.inStr) throw new Error('the file is incomplete');
      return this.members;
    }
  };

  /* ---------- fingerprints (for "Check a saved file") ---------- */
  const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, kk) => (o[kk] = x[kk], o), {}) : x));
  const IGNORE = ['updatedAt', 'exportRequestedAt', 'exportRequestedKey', 'verifiedAt', 'verifiedKey', 'lastOpenedAt'];
  L.recordKey = function (prefix, rec) {
    const o = {};
    for (const k of Object.keys(rec).sort()) if (!IGNORE.includes(k)) o[k] = rec[k];
    return prefix + '-sha256-' + SC.sha256(new TextEncoder().encode(stable(o)));
  };
  L.songKey = (s) => L.recordKey('s1', s);
  // A mark made before the SHA-256 fingerprints (0.9.3): its key can never match again, though nothing changed.
  L.legacyKey = (k) => typeof k === 'string' && k !== '' && !/-sha256-/.test(k);
  L.setlistKey = (s) => L.recordKey('l1', s);

  /* ---------- musical suggestions ---------- */
  // Krumhansl–Kessler key profiles.
  const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const corr = (x, y) => {
    const n = x.length, mx = x.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n;
    let s = 0, sx = 0, sy = 0;
    for (let i = 0; i < n; i++) { s += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; }
    return sx && sy ? s / Math.sqrt(sx * sy) : 0;
  };
  /* Key candidates for a melody (notes with midi, start, end), best first. A short melody often
     fits several keys: "uncertain" is then the honest answer, and the candidates are suggestions. */
  L.keyCandidates = function (notes) {
    const h = new Array(12).fill(0);
    let n = 0;
    for (const x of notes || []) { if (!Number.isFinite(x.midi)) continue; h[((Math.round(x.midi) % 12) + 12) % 12] += Math.max(0.05, (x.end - x.start) || 0.3); n++; }
    if (n < 3) return { candidates: [], uncertain: true, reason: 'too few notes' };
    const c = [];
    for (let r = 0; r < 12; r++) {
      const rot = (p) => p.map((_, i) => p[(i - r + 12) % 12]);
      c.push({ key: MAJOR_NAMES[r], score: corr(h, rot(MAJ)) });
      c.push({ key: MINOR_NAMES[r], score: corr(h, rot(MIN)) });
    }
    c.sort((a, b) => b.score - a.score);
    const top = c.slice(0, 3).map((x) => ({ key: x.key, score: +x.score.toFixed(2) }));
    // a melody that uses the twelve notes about equally (a chromatic run) has no key; a correlation would still
    // pick one from tiny differences in length, so it is called uncertain whatever the scores say
    const mean = h.reduce((a, b) => a + b, 0) / 12, flat = h.every((v) => v > 0) && Math.sqrt(h.reduce((a, v) => a + (v - mean) * (v - mean), 0) / 12) < 0.25 * mean;
    const uncertain = n < 8 || flat || top[0].score < 0.6 || top[0].score - top[1].score < 0.08;
    return { candidates: top, uncertain, reason: n < 8 ? 'short melody' : flat ? 'the melody uses every note about equally (chromatic)' : uncertain ? 'several keys fit about equally' : '' };
  };
  /* ---------- chord shapes (diagrams) ---------- */
  /* The notes of a chord quality, as half steps above the root: the ones a shape must have, and
     the ones it may leave out (usually the fifth). Unknown qualities fall back to the triad (with
     a seventh when the name has one), and say so. */
  function chordIntervals(q) {
    q = String(q || '').replace(/[()]/g, '').replace(/♭/g, 'b').replace(/♯/g, '#');
    const T = {
      '': [[0, 4], [7]], M: [[0, 4], [7]], maj: [[0, 4], [7]], m: [[0, 3], [7]], min: [[0, 3], [7]], '-': [[0, 3], [7]], 5: [[0, 7], []],
      dim: [[0, 3, 6], []], o: [[0, 3, 6], []], '°': [[0, 3, 6], []], dim7: [[0, 3, 6, 9], []], o7: [[0, 3, 6, 9], []], '°7': [[0, 3, 6, 9], []],
      m7b5: [[0, 3, 6, 10], []], 'm7-5': [[0, 3, 6, 10], []], 'ø': [[0, 3, 6, 10], []], 'ø7': [[0, 3, 6, 10], []],
      aug: [[0, 4, 8], []], '+': [[0, 4, 8], []], sus: [[0, 5], [7]], sus4: [[0, 5], [7]], sus2: [[0, 2], [7]],
      7: [[0, 4, 10], [7]], maj7: [[0, 4, 11], [7]], M7: [[0, 4, 11], [7]], '^7': [[0, 4, 11], [7]], 'Δ7': [[0, 4, 11], [7]], 'Δ': [[0, 4, 11], [7]],
      m7: [[0, 3, 10], [7]], min7: [[0, 3, 10], [7]], '-7': [[0, 3, 10], [7]], mmaj7: [[0, 3, 11], [7]], mM7: [[0, 3, 11], [7]],
      6: [[0, 4, 9], [7]], m6: [[0, 3, 9], [7]], 9: [[0, 4, 10, 2], [7]], m9: [[0, 3, 10, 2], [7]], maj9: [[0, 4, 11, 2], [7]],
      add9: [[0, 4, 2], [7]], add2: [[0, 4, 2], [7]], madd9: [[0, 3, 2], [7]], '7sus4': [[0, 5, 10], [7]], '7sus2': [[0, 2, 10], [7]], 69: [[0, 4, 9, 2], [7]],
    };
    if (T[q]) return { req: T[q][0], opt: T[q][1], exact: true };
    const minor = /^(m|min|-)(?!aj)/.test(q);
    return { req: minor ? [0, 3] : [0, 4], opt: [7].concat(/7/.test(q) ? [/maj7|M7/.test(q) ? 11 : 10] : []), exact: false };
  }
  /* A shape for a chord on a guitar tuning (open strings low to high, as MIDI numbers): every note
     the chord needs, its root (or the bass of a slash chord) as the lowest note, unused strings only
     at the low end, within four frets, at most four fingers (one may hold a barre). The easiest
     shape wins: low on the neck, open strings, more strings, fewer fingers. Frets count from the
     nut, or from the capo when there is one. Returns { frets (-1: not played), base (the fret the
     diagram starts at), barre, exact } or null. */
  const shapeCache = new Map();
  // Standard tuning: the open shapes everyone learns, then the E-shape and A-shape barre chords.
  const x = -1;
  const OPEN = {
    C: [x, 3, 2, 0, 1, 0], C7: [x, 3, 2, 3, 1, 0], Cmaj7: [x, 3, 2, 0, 0, 0], Cadd9: [x, 3, 2, 0, 3, 0], Csus2: [x, 3, 0, 0, 1, 3], Csus4: [x, 3, 3, 0, 1, 1], 'C/G': [3, 3, 2, 0, 1, 0], 'C/E': [0, 3, 2, 0, 1, 0],
    D: [x, x, 0, 2, 3, 2], Dm: [x, x, 0, 2, 3, 1], D7: [x, x, 0, 2, 1, 2], Dmaj7: [x, x, 0, 2, 2, 2], Dm7: [x, x, 0, 2, 1, 1], Dsus2: [x, x, 0, 2, 3, 0], Dsus4: [x, x, 0, 2, 3, 3], 'D/F#': [2, x, 0, 2, 3, 2], Dadd9: [x, 5, 4, 2, 3, 0], D6: [x, x, 0, 2, 0, 2],
    E: [0, 2, 2, 1, 0, 0], Em: [0, 2, 2, 0, 0, 0], E7: [0, 2, 0, 1, 0, 0], Em7: [0, 2, 0, 0, 0, 0], Emaj7: [0, 2, 1, 1, 0, 0], Esus4: [0, 2, 2, 2, 0, 0], Esus2: [0, 2, 4, 4, 0, 0],
    F: [1, 3, 3, 2, 1, 1], Fmaj7: [x, x, 3, 2, 1, 0], 'F/C': [x, 3, 3, 2, 1, 1],
    G: [3, 2, 0, 0, 0, 3], G7: [3, 2, 0, 0, 0, 1], Gmaj7: [3, 2, 0, 0, 0, 2], G6: [3, 2, 0, 0, 0, 0], Gsus4: [3, x, 0, 0, 1, 3], 'G/B': [x, 2, 0, 0, 0, 3], 'G/D': [x, x, 0, 0, 0, 3], Gadd9: [3, 0, 0, 2, 0, 3],
    A: [x, 0, 2, 2, 2, 0], Am: [x, 0, 2, 2, 1, 0], A7: [x, 0, 2, 0, 2, 0], Am7: [x, 0, 2, 0, 1, 0], Amaj7: [x, 0, 2, 1, 2, 0], Asus2: [x, 0, 2, 2, 0, 0], Asus4: [x, 0, 2, 2, 3, 0], A6: [x, 0, 2, 2, 2, 2], 'Am/G': [3, 0, 2, 2, 1, 0], 'A/C#': [x, 4, 2, 2, 2, 0],
    B7: [x, 2, 1, 2, 0, 2],
  };
  const FORMS = { // [E-shape on the low E string, A-shape on the A string], frets above the barre
    '': [[0, 2, 2, 1, 0, 0], [x, 0, 2, 2, 2, 0]], m: [[0, 2, 2, 0, 0, 0], [x, 0, 2, 2, 1, 0]], 7: [[0, 2, 0, 1, 0, 0], [x, 0, 2, 0, 2, 0]],
    m7: [[0, 2, 0, 0, 0, 0], [x, 0, 2, 0, 1, 0]], maj7: [[0, 2, 1, 1, 0, 0], [x, 0, 2, 1, 2, 0]], sus4: [[0, 2, 2, 2, 0, 0], [x, 0, 2, 2, 3, 0]], sus2: [null, [x, 0, 2, 2, 0, 0]],
  };
  const formOf = (q) => ({ M: '', maj: '', min: 'm', '-': 'm', min7: 'm7', '-7': 'm7', M7: 'maj7', sus: 'sus4' }[q] != null ? { M: '', maj: '', min: 'm', '-': 'm', min7: 'm7', '-7': 'm7', M7: 'maj7', sus: 'sus4' }[q] : q);
  // a barre only when four fingers are not enough: across every string from the lowest one at the lowest fret
  function barreOf(fr) {
    const held = fr.filter((f) => f > 0);
    if (held.length <= 4) return null;
    const minF = Math.min.apply(null, held), from = fr.indexOf(minF);
    return fr.slice(from).every((f) => f >= minF) ? { fret: minF, from, to: fr.length - 1 } : null;
  }
  function standardShape(p, name) {
    const spell = (r) => SHARP[r] + p.quality + (p.bass != null ? '/' + SHARP[p.bass] : ''), flat = (r) => FLAT[r] + p.quality + (p.bass != null ? '/' + FLAT[p.bass] : '');
    const known = OPEN[name] || OPEN[spell(p.root)] || OPEN[flat(p.root)];
    if (known) return { frets: known.slice(), base: 1, barre: barreOf(known), exact: true };
    const f = FORMS[formOf(p.quality)];
    if (!f || p.bass != null) return null;
    const cands = [];
    if (f[0]) cands.push({ r: (p.root - 4 + 12) % 12, t: f[0], from: 0 });
    if (f[1]) cands.push({ r: (p.root - 9 + 12) % 12, t: f[1], from: 1 });
    const c = cands.filter((k) => k.r > 0).sort((a, b) => a.r - b.r)[0];
    if (!c) return null;
    const frets = c.t.map((v) => (v < 0 ? -1 : v + c.r)), maxF = Math.max.apply(null, frets);
    return { frets, base: maxF > 4 ? c.r : 1, barre: { fret: c.r, from: c.from, to: 5 }, exact: true };
  }
  L.chordShape = function (name, tuning) {
    tuning = tuning || L.TUNINGS.standard.strings;
    const ck = name + '|' + tuning.join(',');
    if (shapeCache.has(ck)) return shapeCache.get(ck);
    const p = L.parseChord(name);
    let best = null;
    const std = tuning.join() === L.TUNINGS.standard.strings.join();
    if (p && std) { const sh = standardShape(p, name); if (sh) { best = Object.assign({ name }, sh); shapeCache.set(ck, best); return best; } }
    if (p) {
      const iv = chordIntervals(p.quality), req = iv.req.map((i) => (p.root + i) % 12), all = new Set(req.concat(iv.opt.map((i) => (p.root + i) % 12)));
      const bass = p.bass != null ? p.bass : p.root, n = tuning.length;
      if (p.bass != null) all.add(p.bass);
      for (let w = 0; w <= 9; w++) {
        const opts = tuning.map((open) => {
          const o = [-1];
          if (all.has(open % 12)) o.push(0);
          for (let f = Math.max(1, w); f <= w + 3; f++) if (all.has((open + f) % 12)) o.push(f);
          return o;
        });
        const frets = new Array(n);
        const visit = (s) => {
          if (s < n) { for (const f of opts[s]) { frets[s] = f; visit(s + 1); } return; }
          const play = []; let started = false, ok = true;
          for (let i = 0; i < n; i++) { if (frets[i] >= 0) { started = true; play.push(i); } else if (started) { ok = false; break; } }
          if (!ok || play.length < Math.min(4, n)) return;
          if ((tuning[play[0]] + frets[play[0]]) % 12 !== bass) return;
          const pcs = new Set(play.map((i) => (tuning[i] + frets[i]) % 12));
          if (!req.every((x) => pcs.has(x)) || (p.bass != null && !pcs.has(p.bass))) return;
          const fr = play.filter((i) => frets[i] > 0).map((i) => frets[i]);
          const minF = fr.length ? Math.min.apply(null, fr) : 0, maxF = fr.length ? Math.max.apply(null, fr) : 0;
          if (maxF - minF > 3) return;
          // a barre: the index finger across every string from the lowest one at the lowest fret upwards
          const atMin = play.filter((i) => frets[i] === minF && minF > 0);
          let barre = null, fingers = fr.length;
          if (atMin.length >= 2 && fr.length > 4) { // a barre only when four fingers are not enough
            const from = atMin[0];
            if (play.filter((i) => i >= from).every((i) => frets[i] >= minF)) { barre = { fret: minF, from, to: n - 1 }; fingers = 1 + fr.filter((f) => f > minF).length; }
          }
          if (fingers > 4) return;
          const opens = play.filter((i) => frets[i] === 0).length;
          // open strings ringing between fretted ones high on the neck are awkward to hear and to hold
          const lo = play.find((i) => frets[i] > 0), hi = [...play].reverse().find((i) => frets[i] > 0);
          const between = minF >= 3 && lo != null ? play.filter((i) => i > lo && i < hi && frets[i] === 0).length : 0;
          const score = minF * 1.2 + maxF * 0.25 + fingers * 0.45 + (barre ? 1.2 : 0) - play.length * 0.7 - opens * 0.35 - (pcs.size >= req.length + iv.opt.length ? 0.4 : 0) + between * 1.2;
          if (!best || score < best.score) best = { frets: frets.slice(), score, barre, minF, maxF };
        };
        visit(0);
      }
      if (best) best = { name, frets: best.frets, base: best.maxF > 4 ? best.minF : 1, barre: best.barre, exact: iv.exact };
    }
    shapeCache.set(ck, best);
    return best;
  };
  /* A chord diagram as SVG markup (no page needed): strings upright, low string on the left,
     x for a string not played, o for an open one, the fret the diagram starts at when it is not
     the first. Colours come from the page (currentColor). */
  L.chordDiagram = function (shape, title) {
    const n = shape.frets.length, W = 64, H = 78, x0 = 12, y0 = 18, sw = (W - 2 * x0 + 4) / (n - 1), fh = 13;
    const X = (i) => x0 + i * sw, rows = 4;
    let s = `<svg class="chord-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${title || shape.name}: ${shape.frets.map((f) => (f < 0 ? 'x' : f)).join(' ')}">`;
    s += `<g stroke="currentColor" fill="none" opacity="0.85">`;
    for (let i = 0; i < n; i++) s += `<line x1="${X(i)}" y1="${y0}" x2="${X(i)}" y2="${y0 + rows * fh}" stroke-width="1"/>`;
    for (let r = 0; r <= rows; r++) s += `<line x1="${X(0)}" y1="${y0 + r * fh}" x2="${X(n - 1)}" y2="${y0 + r * fh}" stroke-width="${r === 0 && shape.base === 1 ? 3 : 1}"/>`;
    s += '</g>';
    if (shape.base > 1) s += `<text x="${X(n - 1) + 3}" y="${y0 + fh * 0.75}" font-size="8" fill="currentColor">${shape.base}fr</text>`;
    shape.frets.forEach((f, i) => {
      if (f < 0) s += `<text x="${X(i)}" y="${y0 - 5}" font-size="8" text-anchor="middle" fill="currentColor">×</text>`;
      else if (f === 0) s += `<circle cx="${X(i)}" cy="${y0 - 8}" r="2.6" fill="none" stroke="currentColor" stroke-width="1"/>`;
    });
    if (shape.barre) {
      const r = shape.barre.fret - shape.base;
      s += `<rect x="${X(shape.barre.from) - 3.5}" y="${y0 + r * fh + fh / 2 - 3.5}" width="${X(shape.barre.to) - X(shape.barre.from) + 7}" height="7" rx="3.5" fill="currentColor"/>`;
    }
    shape.frets.forEach((f, i) => {
      if (f > 0 && !(shape.barre && f === shape.barre.fret && i >= shape.barre.from)) s += `<circle cx="${X(i)}" cy="${y0 + (f - shape.base) * fh + fh / 2}" r="3.6" fill="currentColor"/>`;
    });
    return s + '</svg>';
  };
  // The different chords of a chart in the order they first appear (moved by shift half steps)
  L.chartChords = function (text, shift, flats) {
    const out = [];
    for (const line of L.parseChart(text).lines) {
      if (line.type !== 'lyric') continue;
      for (const c of line.chords) { const t = L.transposeChord(c.chord, shift || 0, flats); if (L.parseChord(t) && !out.includes(t)) out.push(t); }
    }
    return out;
  };

  /* ---------- chords that could go with a captured melody (suggestions) ---------- */
  /* The tempo that best explains where notes start: tried from 50 to 180 beats per minute with a
     preference for moderate tempos (a melody that fits 100 also fits 200). Returns the beat length
     (seconds), where the beat grid falls, and how well the notes fit it. Free-time singing has no
     single tempo, so this is a suggestion, said to be uncertain when the fit is loose. */
  L.estimateTempo = function (notes) {
    const on = (notes || []).filter((n) => Number.isFinite(n.start) && Number.isFinite(n.end)).map((n) => ({ t: n.start, w: Math.min(1.5, Math.max(0.1, n.end - n.start)) }));
    if (on.length < 4) return { bpm: null, uncertain: true, reason: 'too few notes' };
    on.splice(400); // a long melody's first 400 notes say enough about its beat
    const tw = on.reduce((a, x) => a + x.w, 0);
    let best = null;
    for (let bpm = 50; bpm <= 180; bpm++) {
      const P = 60 / bpm, sig = Math.max(0.035, 0.08 * P);
      let fit = -1, phase = 0;
      for (let k = 0; k < 32; k++) {
        const ph = on[0].t + (k / 32) * P;
        let sc = 0;
        for (const x of on) { const d = (((x.t - ph) % P) + P) % P, dist = Math.min(d, P - d); sc += x.w * Math.exp(-(dist * dist) / (2 * sig * sig)); }
        if (sc > fit) { fit = sc; phase = ph; }
      }
      fit /= tw;
      const prior = Math.exp(-Math.pow(Math.log2(bpm / 96), 2) / (2 * 0.45 * 0.45));
      if (!best || fit * prior > best.v) best = { v: fit * prior, bpm, beat: P, phase, fit };
    }
    return { bpm: best.bpm, beat: best.beat, phase: best.phase, fit: +best.fit.toFixed(2), uncertain: best.fit < 0.75 || on.length < 8, reason: best.fit < 0.75 ? 'the notes do not keep a steady beat' : on.length < 8 ? 'short melody' : '' };
  };
  const DEG = {
    major: [['I', 0, 'maj'], ['ii', 2, 'min'], ['iii', 4, 'min'], ['IV', 5, 'maj'], ['V', 7, 'maj'], ['vi', 9, 'min'], ['bVII', 10, 'maj'], ['I7', 0, '7'], ['IV7', 5, '7'], ['V7', 7, '7'],
      ['iv', 5, 'min'], ['bVI', 8, 'maj'], ['bIII', 3, 'maj']], // (borrowed from the minor key: used only by the moods)
    minor: [['i', 0, 'min'], ['III', 3, 'maj'], ['iv', 5, 'min'], ['v', 7, 'min'], ['V', 7, 'maj'], ['VI', 8, 'maj'], ['VII', 10, 'maj'], ['i7', 0, 'm7'], ['iv7', 5, 'm7'], ['v7', 7, 'm7'],
      ['IV', 5, 'maj']], // (the Dorian major four: used only by the moods)
  };
  /* Four moods for the same melody (creative possibilities, not rules). Each mood has its own family of chords
     for a major and a minor key, how much it leans on each chord, the moves it likes and where it likes to end.
     The melody still decides: every chord is scored on how many of the sung notes in its bar belong to it, and a
     chord that clashes with the melody loses whatever the mood prefers, so a melody that spells out its chords
     gets the same chords in every mood (and the app says so). Triads only, so shapes, playback, copy and
     parsing all work as they do for the other styles. */
  const MOODS = {
    warm: { label: 'Warm / hopeful', words: 'major chords and gentle homecomings (IV to I, V to I)',
      major: { chords: ['I', 'ii', 'IV', 'V', 'vi'], prior: { I: 0.2, IV: 0.16, V: 0.12, vi: 0.12, ii: 0.06 }, move: { 'I>V': 0.12, 'V>vi': 0.16, 'vi>IV': 0.16, 'IV>I': 0.14, 'V>I': 0.2, 'ii>V': 0.12, 'IV>V': 0.08 }, end: { I: 0.45 } },
      minor: { chords: ['i', 'III', 'iv', 'VI', 'VII', 'V'], prior: { III: 0.2, VI: 0.2, VII: 0.15, i: 0.08, iv: 0.04, V: 0.05 }, move: { 'VI>VII': 0.15, 'VII>III': 0.15, 'iv>i': 0.1, 'VII>i': 0.1, 'III>VI': 0.1, 'V>i': 0.15 }, end: { i: 0.25, III: 0.25 } } },
    melancholy: { label: 'Melancholy / intimate', words: 'minor chords in a major key, a soft landing',
      major: { chords: ['I', 'ii', 'iii', 'IV', 'V', 'vi'], prior: { vi: 0.25, ii: 0.12, iii: 0.1, IV: 0.12, I: 0.06, V: 0.02 }, move: { 'IV>vi': 0.12, 'iii>vi': 0.15, 'vi>ii': 0.1, 'ii>IV': 0.08, 'vi>IV': 0.1, 'IV>I': 0.1 }, end: { vi: 0.35, I: 0.3, IV: 0.1 } },
      minor: { chords: ['i', 'III', 'iv', 'v', 'VI'], prior: { i: 0.12, iv: 0.15, VI: 0.15, v: 0.1, III: 0.06 }, move: { 'iv>i': 0.15, 'VI>iv': 0.12, 'i>VI': 0.12, 'v>i': 0.1, 'i>iv': 0.1, 'III>VI': 0.08 }, end: { i: 0.45 } } },
    dark: { label: 'Dark / tense', words: 'chords borrowed from the minor key (iv, ♭VI, ♭VII), or the minor key\'s tense major V',
      major: { chords: ['I', 'iv', 'bVI', 'bVII', 'vi', 'iii', 'V', 'IV'], prior: { I: 0.12, iv: 0.15, bVI: 0.15, vi: 0.1, bVII: 0.06, iii: 0.06, V: 0.04, IV: 0 }, move: { 'iv>I': 0.2, 'bVI>bVII': 0.12, 'bVII>I': 0.1, 'bVI>iv': 0.1, 'vi>iv': 0.1, 'I>bVI': 0.08 }, end: { I: 0.3, vi: 0.2 } },
      minor: { chords: ['i', 'iv', 'V', 'VI', 'v', 'VII'], prior: { i: 0.25, iv: 0.15, V: 0.12, VI: 0.1, v: 0.05, VII: 0.02 }, move: { 'V>i': 0.3, 'VI>V': 0.12, 'iv>V': 0.12, 'i>iv': 0.08, 'iv>i': 0.1 }, end: { i: 0.45, V: 0.1 } } },
    americana: { label: 'Open road / Americana', words: 'I, IV and V with the flat-seven chord',
      major: { chords: ['I', 'IV', 'V', 'bVII', 'ii', 'vi'], prior: { I: 0.22, IV: 0.22, V: 0.14, bVII: 0.12, ii: 0.03, vi: 0.02 }, move: { 'I>IV': 0.18, 'IV>I': 0.2, 'V>I': 0.2, 'bVII>IV': 0.15, 'bVII>I': 0.12, 'I>bVII': 0.1, 'IV>V': 0.1, 'V>IV': 0.08 }, end: { I: 0.45 } },
      minor: { chords: ['i', 'VII', 'VI', 'IV', 'III', 'iv'], prior: { i: 0.22, VII: 0.18, VI: 0.1, IV: 0.08, III: 0.06, iv: 0.03 }, move: { 'VII>i': 0.18, 'i>VII': 0.1, 'VI>VII': 0.12, 'IV>i': 0.1, 'i>IV': 0.08 }, end: { i: 0.45 } } },
  };
  L.MOODS = Object.freeze(Object.keys(MOODS).map((id) => ({ id, label: MOODS[id].label, words: MOODS[id].words })));
  // Which chords each style picks from. Folk adds the flat seventh chord (G C D F in G, the
  // Mixolydian sound of much Americana); blues uses seventh chords, with blue notes counted as fitting.
  const STYLES = {
    simple: { major: ['I', 'IV', 'V', 'vi'], minor: ['i', 'iv', 'V', 'VI', 'VII'] },
    full: { major: ['I', 'ii', 'iii', 'IV', 'V', 'vi'], minor: ['i', 'III', 'iv', 'v', 'V', 'VI', 'VII'] },
    folk: { major: ['I', 'IV', 'V', 'vi', 'bVII'], minor: ['i', 'iv', 'v', 'VI', 'VII'] },
    blues: { major: ['I7', 'IV7', 'V7'], minor: ['i7', 'iv7', 'v7'] },
  };
  const QUAL = { maj: [[4, 7], ''], min: [[3, 7], 'm'], 7: [[4, 7, 10], '7'], m7: [[3, 7, 10], 'm7'] };
  const PRIOR = { I: 0.15, i: 0.15, V: 0.1, IV: 0.1, iv: 0.1, vi: 0.05, VI: 0.05, VII: 0.03, bVII: 0.05, I7: 0.15, IV7: 0.1, V7: 0.1, i7: 0.15, iv7: 0.1, v7: 0.08 };
  const MOVE = { 'V>I': 0.25, 'V>i': 0.25, 'IV>I': 0.12, 'iv>i': 0.12, 'ii>V': 0.15, 'IV>V': 0.1, 'iv>V': 0.1, 'vi>ii': 0.05, 'vi>IV': 0.05, 'VII>i': 0.1, 'VI>VII': 0.08, 'I>IV': 0.05, 'I>V': 0.05, 'i>iv': 0.05, 'i>VI': 0.04,
    'bVII>I': 0.15, 'I>bVII': 0.04, 'bVII>IV': 0.08, 'V7>I7': 0.2, 'IV7>I7': 0.12, 'I7>IV7': 0.06, 'V7>IV7': 0.1, 'v7>i7': 0.15, 'iv7>i7': 0.12, 'i7>iv7': 0.06 };
  const FOLK_MOVE = { 'v>i': 0.12 }; // the minor v going home, folk style (only there, so the other styles stay as they were)
  const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
  const BLUES_SCALE = { major: [0, 2, 3, 4, 5, 7, 9, 10], minor: [0, 2, 3, 5, 6, 7, 8, 10] };
  const HOME = ['I', 'i', 'I7', 'i7'];
  /* Chords for a melody, one per bar (or two per bar), from the chords of its key: each chord is
     judged by how many of the melody's notes in its bar belong to it (longer notes and notes at
     the start of the bar count more), then the whole sequence is chosen together so that common
     moves (V to I, IV to I, ii to V) and starting and ending on the home chord are preferred.
     opts: key ("G", "Em"; the most likely key when left out), style ("simple": I IV V vi, or
     "full": every chord of the key), per ("bar" or "half"), beatsPerBar (4), bpm (to override the
     estimate). Returns the key, the tempo, and segments { start, end, chord, alts, fit, roman }.
     These are suggestions: a melody fits many chord sequences. */
  L.suggestChords = function (notes, opts) {
    opts = opts || {};
    notes = (notes || []).filter((n) => Number.isFinite(n.midi) && Number.isFinite(n.start) && n.end > n.start).slice().sort((a, b) => a.start - b.start);
    const kc = L.keyCandidates(notes);
    // Melodies usually end on their home note: among keys that fit about as well as the best, take
    // the one whose home note is the melody's last note.
    const last = notes.length ? ((Math.round(notes[notes.length - 1].midi) % 12) + 12) % 12 : -1;
    const home = kc.candidates.find((c) => kc.candidates[0].score - c.score <= 0.1 && (L.parseKey(c.key) || {}).root === last);
    const keyName = opts.key || ((home || kc.candidates[0]) && (home || kc.candidates[0]).key) || '';
    const k = L.parseKey(keyName);
    if (!notes.length || !k) return { key: keyName, segments: [], keyCandidates: kc, reason: notes.length ? 'no key' : 'no notes' };
    const mode = k.minor ? 'minor' : 'major', flats = L.prefersFlats(k.name);
    const names = flats ? FLAT : SHARP;
    const style = STYLES[opts.style] ? opts.style : 'simple';
    const mood = MOODS[opts.mood] ? MOODS[opts.mood][mode] : null; // a mood replaces the style's chords, weights and moves
    const use = (mood ? mood.chords : STYLES[style][mode]).map((r) => DEG[mode].find((d) => d[0] === r));
    const prior = (r) => (mood ? mood.prior[r] || 0 : PRIOR[r] || 0);
    const chords = use.map(([roman, deg, q]) => {
      const root = (k.root + deg) % 12;
      // a chord borrowed a flat degree down (♭III, ♭VI, ♭VII) is spelled with a flat: B♭ in C, never A#
      return { roman, root, pcs: [root].concat(QUAL[q][0].map((iv) => (root + iv) % 12)), name: (roman[0] === 'b' ? FLAT : names)[root] + QUAL[q][1] };
    });
    const scale = (style === 'blues' ? BLUES_SCALE : SCALE)[mode].map((d) => (k.root + d) % 12);
    // the grid: bars from the tempo (estimated unless given), the first note taken as a downbeat
    const est = L.estimateTempo(notes);
    const bpm = opts.bpm > 0 ? +opts.bpm : est.bpm;
    const beats = (opts.beatsPerBar > 0 ? +opts.beatsPerBar : 4) / (opts.per === 'half' ? 2 : 1);
    const t0 = notes[0].start, tEnd = Math.max.apply(null, notes.map((n) => n.end));
    let len, start = t0;
    if (bpm) {
      const P = 60 / bpm;
      len = beats * P;
      if (opts.bpm > 0 && opts.origin != null) { // a known beat (sung to while recording): bars counted from it, so a pickup stays a pickup
        const bar = (opts.beatsPerBar > 0 ? +opts.beatsPerBar : 4) * P;
        start = opts.origin + Math.floor((t0 - opts.origin + 1e-6) / bar) * bar;
      } else if (!(opts.bpm > 0) && est.phase != null) { const g = est.phase + Math.round((t0 - est.phase) / P) * P; start = Math.min(t0, g); }
    } else len = 2;
    const count = Math.max(1, Math.ceil((tEnd - start - 1e-6) / len));
    const segs = [];
    for (let i = 0; i < count; i++) segs.push({ start: +(start + i * len).toFixed(3), end: +(start + (i + 1) * len).toFixed(3) });
    const local = segs.map((sg) => {
      let tw = 0; const sc = chords.map(() => 0), inTone = chords.map(() => 0);
      for (const n of notes) {
        const ov = Math.min(n.end, sg.end) - Math.max(n.start, sg.start);
        if (ov <= 0) continue;
        const w = ov * (n.start >= sg.start && n.start < sg.start + len * 0.25 ? 1.3 : 1), pc = ((Math.round(n.midi) % 12) + 12) % 12;
        tw += w;
        chords.forEach((c, j) => {
          // with a mood, a note that rubs against the chord (a half step above one of its notes, as F over C, or a
          // tritone from its root, as E over B♭) counts nearly as badly as a note outside the key, so the borrowed
          // colours go only where the melody lets them
          const t = pc === c.root ? 1.15 : c.pcs.includes(pc) ? 1 : mood && (c.pcs.includes((pc + 11) % 12) || (pc - c.root + 12) % 12 === 6) ? -0.55 : scale.includes(pc) ? -0.1 : -0.7;
          sc[j] += w * t; if (c.pcs.includes(pc)) inTone[j] += w;
        });
      }
      return { sc: sc.map((x) => (tw ? x / tw : 0)), fit: inTone.map((x) => (tw ? x / tw : null)) };
    });
    // the whole sequence at once (Viterbi): fit in each bar, how common each chord is, and the moves
    const N = segs.length, C = chords.length, isHome = (c) => HOME.includes(c.roman);
    const ending = (c) => (mood ? mood.end[c.roman] || 0 : isHome(c) ? 0.35 : c.roman === 'V' || c.roman === 'V7' ? 0.1 : 0);
    const score = (i, j) => local[i].sc[j] + prior(chords[j].roman) + (i === 0 && isHome(chords[j]) ? 0.25 : 0) + (i === N - 1 ? ending(chords[j]) : 0);
    let best = chords.map((_, j) => score(0, j)); const back = [];
    for (let i = 1; i < N; i++) {
      const nb = [], bk = [];
      for (let j = 0; j < C; j++) {
        let m = -Infinity, arg = 0;
        for (let a = 0; a < C; a++) { const mv = chords[a].roman + '>' + chords[j].roman, v = best[a] + (mood ? mood.move[mv] || 0 : (MOVE[mv] || 0) + (style === 'folk' ? FOLK_MOVE[mv] || 0 : 0)); if (v > m) { m = v; arg = a; } }
        nb.push(m + score(i, j)); bk.push(arg);
      }
      best = nb; back.push(bk);
    }
    const pick = new Array(N); pick[N - 1] = best.indexOf(Math.max.apply(null, best));
    for (let i = N - 1; i > 0; i--) pick[i - 1] = back[i - 1][pick[i]];
    const out = segs.map((sg, i) => {
      const c = chords[pick[i]];
      const alts = chords.map((x, j) => ({ x, v: local[i].sc[j] + prior(x.roman) })).filter((a) => a.x !== c).sort((a, b) => b.v - a.v).slice(0, 3).map((a) => a.x.name);
      return Object.assign(sg, { chord: c.name, roman: c.roman, pcs: c.pcs, alts, fit: local[i].fit[pick[i]] == null ? null : +local[i].fit[pick[i]].toFixed(2) });
    });
    return { key: k.name, keyUncertain: !opts.key && kc.uncertain, keyByEnding: !opts.key && !!home && home !== kc.candidates[0], autoKey: ((home || kc.candidates[0]) || {}).key || '', keyCandidates: kc, mode, bpm, bpmUncertain: !(opts.bpm > 0) && (est.uncertain || !bpm), tempoReason: est.reason || '', tempoFit: est.fit == null ? null : est.fit, mood: mood ? opts.mood : '', beatsPerChord: beats, segments: out, chords: chords.map((c) => ({ name: c.name, roman: c.roman, pcs: c.pcs })) };
  };
  /* The same melody under all four moods, with the same key, tempo, bars and start: what each mood gives, and
     how far they differ. When the melody's own notes leave no room (they spell out the chords), the moods agree
     and `note` says so instead of pretending otherwise. opts: as for suggestChords (key, bpm, beatsPerBar, per,
     origin). Bounded: one Viterbi pass per mood over the bars. */
  L.moodArrangements = function (notes, opts) {
    const o = Object.assign({}, opts || {});
    if ((notes || []).length < 4) return { key: '', moods: [], distinct: 0, note: notes && notes.length ? 'A few more notes are needed before chords can be suggested.' : 'No notes yet.' };
    const first = L.suggestChords(notes, Object.assign({}, o, { mood: 'warm' }));
    if (!first.segments.length) return { key: first.key, moods: [], distinct: 0, note: first.reason === 'no notes' ? 'No notes yet.' : 'No key could be found.' };
    o.key = o.key || first.key; // every mood uses the same key (and tempo) as the first
    if (!(o.bpm > 0) && first.bpm) o.bpm = first.bpm;
    const moods = L.MOODS.map((m) => {
      const r = m.id === 'warm' ? first : L.suggestChords(notes, Object.assign({}, o, { mood: m.id }));
      return { id: m.id, label: m.label, words: m.words, segments: r.segments, progression: r.segments.map((x) => x.chord).join(' ') };
    });
    const uniq = new Set(moods.map((m) => m.progression));
    const note = uniq.size === 1 ? 'The melody spells out these chords clearly, so all four moods agree here: the notes leave little room for a different colour.'
      : uniq.size < moods.length ? 'Some moods agree: where the melody’s notes outline a chord, every mood has to use it.' : '';
    return { key: first.key, bpm: first.bpm, moods, distinct: uniq.size, note };
  };
  /* Tempo choices for the chord card, in plain words. The beat sung to while recording is the tempo when there is
     one; otherwise the measured guess, with how steady the notes were. Half-time and double-time are offered when
     they stay between 30 and 260 BPM. Choosing one changes only the bars and chord timing, never the audio or
     the notes. */
  /* The range a melody covers, from its lowest to its highest note, in plain words: "E1 to C7, 5 octaves and a minor
     7th (70 semitones)". Every note counts as it stands (the notes are the singer's, corrected or not); nothing is
     moved. Null for no notes. */
  const RANGE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const INTERVALS = ['unison', 'minor 2nd', 'major 2nd', 'minor 3rd', 'major 3rd', '4th', 'tritone', '5th', 'minor 6th', 'major 6th', 'minor 7th', 'major 7th'];
  L.vocalRange = function (notes) {
    const ms = (notes || []).map((n) => Math.round(n.midi)).filter(Number.isFinite);
    if (!ms.length) return null;
    const low = Math.min(...ms), high = Math.max(...ms), span = high - low;
    const name = (m) => RANGE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
    const oct = Math.floor(span / 12), rest = span % 12;
    const size = span === 0 ? 'one note' : oct === 0 ? `a ${INTERVALS[rest]}` : `${oct === 1 ? 'an octave' : oct + ' octaves'}${rest ? ` and a ${INTERVALS[rest]}` : ''}`;
    return { low, high, span, lowName: name(low), highName: name(high), words: span === 0 ? `${name(low)}, ${size}` : `${name(low)} to ${name(high)}, ${size} (${span} semitones)` };
  };
  L.tempoChoices = function (notes, recorded) {
    const est = L.estimateTempo(notes || []);
    const base = recorded && recorded.bpm ? recorded.bpm : est.bpm;
    if (!base) return { bpm: null, free: true, words: 'Free time: no steady beat could be found in these notes, so the bars are only a guide.', choices: [] };
    const free = !recorded && est.fit != null && est.fit < 0.6;
    const words = recorded ? `${base} BPM: the beat you sang to while recording.`
      : free ? `About ${base} BPM, but the notes do not keep a steady beat (free time), so the bars are only a guide.`
      : est.uncertain ? `About ${base} BPM (a guess: ${est.reason || 'the beat is not clear'}).` : `About ${base} BPM, measured from the notes.`;
    const choices = [{ bpm: base, label: recorded ? 'Recorded beat' : 'Measured' }];
    if (Math.round(base / 2) >= 30) choices.push({ bpm: Math.round(base / 2), label: 'Half-time' });
    if (base * 2 <= 260) choices.push({ bpm: base * 2, label: 'Double-time' });
    return { bpm: base, free, recorded: !!recorded, words, choices, fit: est.fit == null ? null : est.fit };
  };
  // A chord chart line for them: "| G | C | D | G |", or "| G C | D G |" with two chords a bar, four bars a line
  L.chordChartText = function (segments, perBar) {
    const per = perBar || 1, bars = [];
    for (let i = 0; i < segments.length; i += per) bars.push(segments.slice(i, i + per).map((s) => s.chord).join(' '));
    const lines = [];
    for (let i = 0; i < bars.length; i += 4) lines.push('| ' + bars.slice(i, i + 4).join(' | ') + ' |');
    return lines.join('\n');
  };

  /* ---------- sheet music (MusicXML) for a captured melody ---------- */
  /* A captured melody as MusicXML, the file notation programs (MuseScore, Finale, Sibelius, Dorico)
     open: one part, the key signature of the key, the tempo, bars of beatsPerBar quarter notes, the
     rhythm rounded to the nearest sixteenth (notes crossing a bar line are tied, gaps become rests),
     and chord symbols over the notes where given. opts: { title, bpm, beatsPerBar, key, chords:
     [{ start, chord }] }. Returns { xml, measures, notes, rounding }. The pitches are exact; the
     rhythm is only as steady as the singing, so the file says it is a rounded transcription. */
  const XML_ESC = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const FIFTHS = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7 };
  const KINDS = { '': 'major', M: 'major', maj: 'major', m: 'minor', min: 'minor', '-': 'minor', 7: 'dominant', maj7: 'major-seventh', M7: 'major-seventh', m7: 'minor-seventh', min7: 'minor-seventh',
    dim: 'diminished', '°': 'diminished', dim7: 'diminished-seventh', m7b5: 'half-diminished', 'ø': 'half-diminished', aug: 'augmented', '+': 'augmented', sus4: 'suspended-fourth', sus: 'suspended-fourth', sus2: 'suspended-second',
    6: 'major-sixth', m6: 'minor-sixth', 9: 'dominant-ninth', maj9: 'major-ninth', m9: 'minor-ninth', 5: 'power' };
  const DUR = [[16, 'whole', 0], [12, 'half', 1], [8, 'half', 0], [6, 'quarter', 1], [4, 'quarter', 0], [3, 'eighth', 1], [2, 'eighth', 0], [1, '16th', 0]];
  /* Spelling-aware key signature. A minor key's relative major is a minor third above, with the
     letter two steps above; pitch class alone would turn Ebm into F# major instead of Gb major.
     Theoretical/double-accidental signatures outside the usual fifteen are DO NOT KNOW, not an
     enharmonic substitution. Returns { fifths, minor, majorName, flats } or null. */
  L.keySignature = function (key) {
    const k = key && typeof key === 'object' ? key : L.parseKey(key);
    if (!k || !Number.isFinite(k.root) || typeof k.name !== 'string') return null;
    let majorName = k.name;
    if (k.minor) {
      const m = /^([A-G])([#b]?)/.exec(k.name);
      if (!m) return null;
      const letters = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
      const majorLetter = letters[(letters.indexOf(m[1]) + 2) % 7], target = (k.root + 3) % 12;
      let accidental = (target - NAT[majorLetter] + 12) % 12;
      if (accidental > 6) accidental -= 12;
      if (Math.abs(accidental) > 1) return null;
      majorName = majorLetter + (accidental === 1 ? '#' : accidental === -1 ? 'b' : '');
    }
    const fifths = FIFTHS[majorName];
    return fifths == null ? null : { fifths, minor: k.minor === true, majorName, flats: fifths < 0 };
  };
  L.musicXML = function (notes, opts) {
    opts = opts || {};
    notes = (notes || []).filter((n) => Number.isFinite(n.midi) && n.end > n.start).slice().sort((a, b) => a.start - b.start);
    const bpm = Math.max(30, Math.min(260, +opts.bpm || 100)), beats = Math.max(1, Math.min(12, +opts.beatsPerBar || 4)), D = 4; // divisions per quarter note
    const P = 60 / bpm, step = P / D, perBar = beats * D;
    // the first bar starts at the first note, or on the known beat's bar line before it (a pickup then starts with rests)
    const t0 = !notes.length ? 0 : opts.origin != null ? opts.origin + Math.floor((notes[0].start - opts.origin + 1e-6) / (beats * P)) * beats * P : notes[0].start;
    const rawKey = opts.key || '', parsedKey = L.parseKey(rawKey);
    if (rawKey && !parsedKey) throw new Error('Key signature is DO NOT KNOW for ' + rawKey + '; MusicXML refused');
    const k = parsedKey || { root: 0, minor: false, name: 'C' };
    const signature = L.keySignature(k);
    if (!signature) throw new Error('Key signature is DO NOT KNOW for ' + k.name + '; MusicXML refused');
    const fifths = signature.fifths, flats = signature.flats;
    // onto the sixteenth grid: each note from its rounded start to its rounded end (at least one step, never past the next note)
    const ev = [];
    notes.forEach((n, i) => {
      const s = Math.max(0, Math.round((n.start - t0) / step));
      let e = Math.max(s + 1, Math.round((n.end - t0) / step));
      if (ev.length && s < ev[ev.length - 1].e) return; // two notes rounded onto the same sixteenth: the first is kept
      const nx = notes[i + 1]; if (nx) e = Math.min(e, Math.max(s + 1, Math.round((nx.start - t0) / step)));
      ev.push({ s, e, midi: Math.round(n.midi) });
    });
    const chords = (opts.chords || []).map((c) => ({ at: Math.max(0, Math.round((c.start - t0) / step)), p: L.parseChord(c.chord), name: c.chord })).filter((c) => c.p).sort((a, b) => a.at - b.at);
    const end = ev.length ? Math.ceil(ev[ev.length - 1].e / perBar) * perBar : perBar;
    // the timeline in pieces that never cross a bar line: notes (tied across bars) and rests
    const items = []; let t = 0;
    const push = (from, to, midi) => { for (let a = from; a < to;) { const b = Math.min(to, (Math.floor(a / perBar) + 1) * perBar); items.push({ a, b, midi, tieStart: midi != null && b < to, tieStop: midi != null && a > from }); a = b; } };
    for (const x of ev) { if (x.s > t) push(t, x.s, null); push(x.s, x.e, x.midi); t = x.e; }
    if (t < end) push(t, end, null);
    const spell = (m) => {
      const pc = ((m % 12) + 12) % 12, oct = Math.floor(m / 12) - 1;
      const name = (flats ? FLAT : SHARP)[pc];
      return { step: name[0], alter: name.length > 1 ? (name[1] === 'b' ? -1 : 1) : 0, octave: name === 'Cb' ? oct + 1 : oct };
    };
    const noteXml = (it, len, first, last) => {
      const d = DUR.find((x) => x[0] <= len), type = d[1], dot = d[2] ? '<dot/>' : '';
      if (it.midi == null) return `<note><rest/><duration>${d[0]}</duration><type>${type}</type>${dot}</note>`;
      const sp = spell(it.midi), ties = [];
      if (it.tieStop || !first) ties.push('stop');
      if (it.tieStart || !last) ties.push('start');
      return `<note><pitch><step>${sp.step}</step>${sp.alter ? `<alter>${sp.alter}</alter>` : ''}<octave>${sp.octave}</octave></pitch><duration>${d[0]}</duration>` +
        ties.map((x) => `<tie type="${x}"/>`).join('') + `<type>${type}</type>${dot}` + (ties.length ? `<notations>${ties.map((x) => `<tied type="${x}"/>`).join('')}</notations>` : '') + '</note>';
    };
    const harmony = (c, offset) => {
      const r = (flats ? FLAT : SHARP)[c.p.root], q = String(c.p.quality).replace(/[()]/g, ''), kind = KINDS[q] || (/^m(?!aj)/.test(q) ? 'minor' : 'major');
      const bass = c.p.bass != null ? (flats ? FLAT : SHARP)[c.p.bass] : '';
      return `<harmony><root><root-step>${r[0]}</root-step>${r.length > 1 ? `<root-alter>${r[1] === 'b' ? -1 : 1}</root-alter>` : ''}</root><kind text="${XML_ESC(q)}">${kind}</kind>` +
        (bass ? `<bass><bass-step>${bass[0]}</bass-step>${bass.length > 1 ? `<bass-alter>${bass[1] === 'b' ? -1 : 1}</bass-alter>` : ''}</bass>` : '') +
        (offset > 0 ? `<offset sound="yes">${offset}</offset>` : '') + '</harmony>';
    };
    let body = '', bar = -1, noteCount = 0;
    for (const it of items) {
      const b = Math.floor(it.a / perBar);
      if (b !== bar) {
        if (bar >= 0) body += '</measure>';
        bar = b;
        body += `<measure number="${b + 1}">`;
        if (b === 0) body += `<attributes><divisions>${D}</divisions><key><fifths>${fifths}</fifths><mode>${k.minor ? 'minor' : 'major'}</mode></key><time><beats>${beats}</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>` +
          `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type><sound tempo="${bpm}"/></direction>`;
      }
      // The cursor is at the start of this note/rest (and within its measure).
      // MusicXML harmony offsets preserve chord onsets inside held notes/rests.
      for (const c of chords) if (c.at >= it.a && c.at < it.b && !c.done) { body += harmony(c, c.at - it.a); c.done = true; }
      // split the length into note values that exist (with ties between them)
      let len = it.b - it.a; const parts = [];
      while (len > 0) { const d = DUR.find((x) => x[0] <= len); parts.push(d[0]); len -= d[0]; }
      parts.forEach((pl, j) => { body += noteXml(it, pl, j === 0, j === parts.length - 1); if (it.midi != null && j === 0 && !it.tieStop) noteCount++; });
    }
    body += '</measure>';
    const title = XML_ESC(opts.title || 'Song idea');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n` +
      `<score-partwise version="4.0"><work><work-title>${title}</work-title></work><identification><encoding><software>Song Catcher</software></encoding>` +
      `<miscellaneous><miscellaneous-field name="note">Transcribed from a recording by Song Catcher: pitches as corrected; rhythm rounded to sixteenth notes at ${bpm} BPM.</miscellaneous-field></miscellaneous></identification>` +
      `<part-list><score-part id="P1"><part-name>Melody</part-name></score-part></part-list><part id="P1">${body}</part></score-partwise>\n`;
    return { xml, measures: bar + 1, notes: noteCount, bpm, beats, scoreOriginSeconds: t0 };
  };

  /* Which harmonica fits a song key in a given position (1st: straight harp; 2nd: cross harp,
     usual for blues; 3rd: often for minor keys). Returns the harmonica key. */
  const POS_SHIFT = { 1: 0, 2: 5, 3: 10, 4: 3, 5: 8, 12: 7 };
  L.harmonicaFor = function (songKey, position) {
    const k = L.parseKey(songKey);
    if (!k || POS_SHIFT[position] == null) return '';
    return MAJOR_NAMES[(k.root + POS_SHIFT[position]) % 12]; // harmonicas are named by their major key
  };
  L.harmonicaSuggestions = function (songKey) {
    const k = L.parseKey(songKey);
    if (!k) return [];
    return (k.minor ? [3, 2, 4] : [1, 2]).map((p) => ({ position: p, harp: L.harmonicaFor(songKey, p) }));
  };

  /* ---------- small helpers ---------- */
  L.fmtDuration = (sec) => { if (sec == null || !isFinite(sec)) return ''; sec = Math.round(sec); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
  // Tap tempo: beats per minute from the times of the last taps (milliseconds).
  L.tapTempo = function (times) {
    const t = times.slice(-8);
    if (t.length < 3) return null;
    const gaps = []; for (let i = 1; i < t.length; i++) gaps.push(t[i] - t[i - 1]);
    gaps.sort((a, b) => a - b);
    const g = gaps[gaps.length >> 1];
    return g > 150 && g < 3000 ? Math.round(60000 / g) : null;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = L;
  else root.SongLib = L;
})(typeof window !== 'undefined' ? window : this);
