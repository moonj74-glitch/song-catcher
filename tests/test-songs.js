// Song Catcher 0.6.0: the song library's logic — permanent identity, lyrics with chords (ChordPro),
// chords and capo, search, song-list import (CSV and Excel, from a FICTIONAL sample list), setlists
// and snapshots, fingerprints, and key/harmonica suggestions.
const L = require('../song-catcher/songs.js');
const SC = require('../song-catcher/detect.js');
const zlib = require('zlib'), fs = require('fs'), path = require('path');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

(async () => {
  /* identity */
  const a = L.newSong({ title: 'Same Title' }), b = L.newSong({ title: 'Same Title' });
  ok(a.id !== b.id && /^song_/.test(a.id) && !a.id.includes('Same'), 'Every song gets its own permanent identity, not taken from its title');
  const old = { id: 'song_x', title: 'Old record', draft: 'words', songwriters: ['Someone'] };
  L.normalizeSong(old);
  ok(old.title === 'Old record' && old.draft === 'words' && old.arrangements.length === 1 && old.songwriters[0].name === 'Someone' && old.authorship === 'unresolved',
    'Filling in an older or partial song record keeps what is there and adds only what is missing');

  /* charts */
  const chart = '{title: Example}\n{key: G}\n{soc}\n[G]Down by the [C]river, [D]slow\n\n[Em]Second stanza line\n{eoc}\n[Verse 2]\nPlain words, no chords\n{c: Repeat chorus}\n{sot}\ne|--0--|\n{eot}\n# a remark';
  const p = L.parseChart(chart);
  const first = p.lines.find((l) => l.type === 'lyric');
  ok(first.text === 'Down by the river, slow' && eq(first.chords, [{ pos: 0, chord: 'G' }, { pos: 12, chord: 'C' }, { pos: 19, chord: 'D' }]),
    'Chords are anchored to the exact place in the words where they were typed');
  ok(p.meta.title === 'Example' && p.meta.key === 'G', 'Title and key directives are read');
  ok(p.lines.some((l) => l.type === 'section' && l.label === 'Chorus') && p.lines.some((l) => l.type === 'section' && l.label === 'Verse 2') && p.lines.some((l) => l.type === 'comment' && l.text === 'Repeat chorus'),
    'Section labels ({soc}, a [Verse 2] line) and comments are recognised');
  ok(p.lines.filter((l) => l.type === 'blank').length === 1 && p.lines.some((l) => l.type === 'pre' && l.text === 'e|--0--|'), 'The stanza break is kept, and tab lines are kept exactly as typed');
  ok(L.lyricsOnly(chart).split('\n')[0] === 'Down by the river, slow', 'Words alone (for search and a lyrics-only view) drop the chords and nothing else');
  ok(eq(L.chunks(first, 0).map((c) => c.chord + '|' + c.text), ['G|Down by the ', 'C|river, ', 'D|slow']), 'Each chord sits over its own piece of the line');

  /* chords, keys, capo */
  ok(L.transposeChord('Am7', 2) === 'Bm7' && L.transposeChord('F#m7b5', -1) === 'Fm7b5' && L.transposeChord('G/B', 1, true) === 'Ab/C' && L.transposeChord('Dsus4', 5) === 'Gsus4',
    'Chords move correctly: Am7 up 2 = Bm7, F#m7b5 down 1 = Fm7b5, G/B up 1 = Ab/C, Dsus4 up 5 = Gsus4');
  ok(L.transposeChord('Chorus', 3) === 'Chorus' && L.transposeChord('N.C.', 2) === 'N.C.' && L.parseChord('Chorus') === null, 'Words that are not chords are never changed');
  const v = L.arrangementView({ key: 'A', capo: 2, chordsAre: 'sounding', tuning: 'standard' });
  ok(v.shapesKey === 'G' && v.shiftForShapes === -2, 'Sounding key A with capo 2: shapes in G, and a chart written in sounding chords is shown in G shapes');
  ok(L.arrangementView({ key: 'E', capo: 1 }).shapesKey === 'Eb' && L.parseKey('f# minor').name === 'F#m' && L.parseKey('F# minor').name === 'F#m' && L.parseKey('Bb').name === 'Bb',
    'Key names follow normal spelling (E with capo 1 = Eb shapes; F# minor; Bb)');

  /* chords over lyrics -> ChordPro */
  const plain = 'G        C\nDown the road we go\nAm   D\n\nNo chords on this line';
  const conv = L.chordsOverLyricsToChordPro(plain);
  ok(conv.text === '[G]Down the [C]road we go\n[Am] [D]\n\nNo chords on this line' && conv.converted === 2,
    'Chords written above the words are anchored to the same syllables; a chord-only line is kept; other lines are untouched');

  /* comparing versions */
  const d = L.diffLines('one\ntwo\nthree', 'one\n2\nthree\nfour');
  ok(eq(d.map((x) => x.op[0] + x.text), ['sone', 'rtwo', 'a2', 'sthree', 'afour']), 'Comparing two versions shows removed and added lines');

  /* search */
  const lib = [
    L.newSong({ title: 'River of Paper Boats', draft: '[G]Paper boats are [C]sailing home', songwriters: [{ name: 'Sample Writer', status: 'entered' }], tags: ['folk'] }),
    L.newSong({ title: 'Lantern Road', altTitles: ['The Long Way'], artist: 'Placeholder Band', privateNotes: 'secret phrase about boats' }),
    L.newSong({ title: 'Boats', authorship: 'cover' }),
  ];
  let r = L.search(lib, 'boats');
  ok(r[0].song.title === 'Boats' && r.length === 2, 'Search puts an exact title first, then other matches');
  ok(L.search(lib, 'sailing home')[0].song.title === 'River of Paper Boats' && L.search(lib, 'sailing home')[0].where === 'lyrics', 'A phrase from the lyrics finds the song');
  ok(L.search(lib, 'long way')[0].song.title === 'Lantern Road' && L.search(lib, 'sample writer').length === 1 && L.search(lib, 'placeholder').length === 1 && L.search(lib, 'folk').length === 1,
    'Other titles, songwriter, artist and tags are searched');
  ok(!L.search(lib, 'secret phrase').length, 'Private notes are never searched');
  ok(L.search(lib, '', { authorship: 'cover' }).length === 1, 'Songs can be filtered (covers only)');

  /* CSV */
  const rows = L.parseCSV('﻿a,"b, with comma","line\nbreak","say ""hi"""\r\n1,2,3,4\n');
  ok(eq(rows, [['a', 'b, with comma', 'line\nbreak', 'say "hi"'], ['1', '2', '3', '4']]), 'CSV: quoted commas, line breaks and quotes inside cells are read correctly');
  ok(eq(L.parseCSV('Title;Key\nOne;G'), [['Title', 'Key'], ['One', 'G']]), 'Semicolon-separated lists are recognised');

  /* importing the FICTIONAL sample list */
  const csv = fs.readFileSync(path.join(__dirname, 'fixtures', 'sample-song-list.csv'), 'utf8');
  const sheet = L.parseCSV(csv);
  let plan = L.planImport(sheet, { songs: [] });
  ok(plan.headerRow === 1 && plan.mapping.slice(0, 11).join(',') === 'title,songwriters,artist,authorship,key,capo,duration,tags,readiness,harmonica,notes',
    'The header row is found below a note line, and every column is matched to a field');
  const byTitle = (t) => plan.items.find((it) => it.fields.title === t);
  const river = byTitle('River of Paper Boats');
  ok(river.fields.authorship === 'original' && river.fields.key === 'G' && river.fields.capo === 2 && river.fields.durationSec === 225 && eq(river.fields.tags, ['folk', 'americana']) && river.fields.harmonicaKey === 'C' && river.fields.harmonicaPosition === '2',
    'A row is read into fields: original (from "Original? Yes"), key G, capo 2, 3:45, two tags, C harp in 2nd position');
  ok(byTitle('The Borrowed Coat').fields.authorship === 'cover' && byTitle('Lantern Road').fields.authorship === 'cowrite' && byTitle('Quote "Test" Song').raw.Notes === 'Line one\nline two',
    '"Original? No" means a cover; co-writes are recognised; original cell values are kept exactly');
  ok(byTitle('Lantern Road').fields.songwriters.every((w) => w.status === 'imported') && byTitle('Lantern Road').fields.songwriters.length === 2,
    'Songwriters from a list are marked as imported, never as confirmed ownership');
  const rep = plan.items.find((it) => it.raw.Notes === 'repeated row');
  ok(rep.status === 'repeated in this file' && rep.action === 'skip' && rep.firstRow === 3, 'A row repeated in the file is flagged and skipped by default');
  const unk = byTitle('Unknown Length Tune');
  ok(unk.issues.length === 6 && !unk.fields.key && !unk.fields.durationSec && !unk.fields.authorship,
    `Values that are not understood are listed, not guessed (${unk.issues.length}: ${unk.issues.join('; ')})`);

  // commit the import, then import the same list again
  const library = [];
  for (const it of plan.items.filter((x) => x.action === 'add')) library.push(L.applyImport(it, null, { fileName: 'sample-song-list.csv', now: 1000 }).song);
  ok(library.length === 5 && library.every((s) => s.source.kind === 'import' && s.source.raw), `5 songs added, each keeping its original row (${library.length})`);
  const coat = library.find((s) => s.title === 'The Borrowed Coat');
  ok(coat.artist === 'The Placeholder Band' && coat.songwriters[0].name === 'Imaginary Composer' && coat.arrangements[0].key === 'D' && coat.arrangements[0].keyStatus === 'imported',
    'Songwriter and recording artist are kept separate; the key is marked as coming from the list');
  plan = L.planImport(sheet, { songs: library });
  ok(plan.items.filter((x) => x.action === 'add').length === 0 && plan.items.filter((x) => x.status === 'already in your library').length === 5,
    'Importing the same list again adds nothing: every song is recognised as already in the library');
  // Jason changes a song in the app, then a later list has a different key: nothing is overwritten
  const lantern = library.find((s) => s.title === 'Lantern Road');
  lantern.arrangements[0].key = 'E';
  const later = sheet.map((row) => row.slice());
  later[3][4] = 'F#m'; later[3][6] = '';
  plan = L.planImport(later, { songs: library });
  const it2 = plan.items.find((x) => x.fields.title === 'Lantern Road');
  ok(it2.action === 'skip' && it2.differences.some((x) => x.field === 'key' && x.have === 'E' && x.file === 'F#m'), 'A later list with a different key shows the difference and changes nothing by default');
  lantern.durationSec = null;
  const filled = L.applyImport(Object.assign({}, it2, { fields: Object.assign({}, it2.fields, { durationSec: 250 }) }), lantern, { fileName: 'later.csv' });
  ok(lantern.arrangements[0].key === 'E' && lantern.durationSec === 250 && filled.filled.includes('length') && !filled.filled.includes('key'),
    '"Fill empty fields only" fills the empty length and leaves the key Jason changed');

  /* Distinct compositions can share a title; all names below are fictional. */
  const creditRows = [['Title', 'Author', 'Artist'], ['Morning Road', 'Writer Alpha', ''], ['Morning Road', 'Writer Beta', '']];
  const creditFirst = L.planImport(creditRows.slice(0, 2));
  const creditSong = L.applyImport(creditFirst.items[0], null, { fileName: 'fictional-credits.csv' }).song;
  const creditNext = L.planImport([creditRows[0], creditRows[2]], { songs: [creditSong] });
  ok(creditNext.items[0].action === 'add' && !creditNext.items[0].match, 'Same title with a different songwriter stays a separate composition');
  const unknownCredit = L.newSong({ title: 'Morning Road' });
  ok(L.planImport(creditRows.slice(0, 2), { songs: [unknownCredit] }).items[0].action === 'add', 'Missing credits do not silently prove that a matching title is a duplicate');
  creditSong.title = 'Renamed locally'; creditSong.songwriters = [{ name: 'Corrected local attribution', status: 'confirmed' }];
  ok(L.planImport(creditRows.slice(0, 2), { songs: [creditSong] }).items[0].action === 'skip', 'An exact original source row is recognised after local title and credit corrections');
  const co = L.planImport([['Title', 'Songwriters', 'Artist'], ['Morning Road', 'Writer Alpha; Writer Beta', 'Example Band'], ['Morning Road', 'Writer Alpha; Writer Gamma', 'Example Band']]);
  ok(co.items.every((x) => x.action === 'add'), 'A common artist and first writer do not collapse different co-writer lists');

  /* Excel: build a small .xlsx here (both compressed and stored entries, as Excel and others save) */
  const zip = (files) => {
    const locals = [], centrals = []; let off = 0;
    for (const [name, text, deflate] of files) {
      const raw = Buffer.from(text, 'utf8'), data = deflate ? zlib.deflateRawSync(raw) : raw, nb = Buffer.from(name), crc = SC.crc32(raw);
      const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(deflate ? 8 : 0, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nb.length, 26);
      const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(deflate ? 8 : 0, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
      locals.push(lh, nb, data); centrals.push(ch, nb); off += 30 + nb.length + data.length;
    }
    const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
    return Buffer.concat([...locals, cd, end]);
  };
  const xlsx = zip([
    ['xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="Songs &amp; Covers" sheetId="1" r:id="rId1"/></sheets></workbook>', true],
    ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Type="ws" Target="worksheets/sheet1.xml"/></Relationships>', false],
    ['xl/sharedStrings.xml', '<sst><si><t>Title</t></si><si><t>Length</t></si><si><r><t>Fictional </t></r><r><t>Song</t></r></si><si><t>Ampersand &amp; Song</t></si></sst>', true],
    ['xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Key</t></is></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>0.0026041666666666665</v></c><c r="C2" t="inlineStr"><is><t>A</t></is></c></row>' +
      '<row r="3"><c r="A3" t="s"><v>3</v></c><c r="C3" t="str"><v>Em</v></c></row></sheetData></worksheet>', true],
  ]);
  const sheets = await L.readXlsx(xlsx.buffer.slice(xlsx.byteOffset, xlsx.byteOffset + xlsx.length));
  ok(sheets.length === 1 && sheets[0].name === 'Songs & Covers' && eq(sheets[0].rows[0], ['Title', 'Length', 'Key']) && sheets[0].rows[1][0] === 'Fictional Song' && eq(sheets[0].rows[2], ['Ampersand & Song', '', 'Em']),
    'An Excel file is read: sheet name, shared and inline text, rich text, and an empty cell in the middle of a row');
  plan = L.planImport(sheets[0].rows, { songs: [] });
  ok(plan.items[0].fields.durationSec === 225 && plan.items[0].fields.key === 'A', 'An Excel time cell (a fraction of a day) is read as a length: 3:45');
  let threw = false; try { await L.readXlsx(new Uint8Array([1, 2, 3]).buffer); } catch (e) { threw = /not a ZIP/.test(e.message); }
  ok(threw, 'A file that is not an Excel file is refused with a clear reason');

  /* setlists and snapshots */
  const s1 = L.newSong({ title: 'Known Length', durationSec: 200, draft: 'v1 words' });
  const s2 = L.newSong({ title: 'Unknown Length', draft: 'other words' });
  s1.versions.push({ id: 'ver1', at: 1, label: 'Gig version', text: '[G]v1 words' }); s1.performVersionId = 'ver1';
  const set = L.newSetlist({ name: 'Friday', gapSec: 20 });
  set.items.push(L.newSetItem(s1.id), L.newSetItem(s2.id));
  set.items[0].introSec = 30;
  const dur = L.setlistDuration(set, { [s1.id]: s1, [s2.id]: s2 });
  ok(dur.total === 200 + L.DEFAULT_SONG_SEC + 30 + 20 && dur.estimated === 1, `Setlist length counts song lengths, introductions and pauses, and says how many are estimates (${L.fmtDuration(dur.total)}, ${dur.estimated} estimated)`);
  const snap = L.snapshotSetlist(set, { [s1.id]: s1, [s2.id]: s2 }, 5000);
  ok(snap.snapshot.items[0].text === '[G]v1 words' && snap.problems.length === 0 && snap.notes.length === 1 && /“Unknown Length” has no performance version chosen, so its writing draft as it is now/.test(snap.notes[0].text) && snap.snapshot.items[1].text === 'other words' && snap.snapshot.items[1].draftUsed,
    'Preparing a setlist freezes each chosen performance version; a song with none chosen gets its writing draft frozen instead (and is named), so the stage is never blank');
  const s3 = L.newSong({ title: 'Empty' });
  const empty = L.snapshotSetlist(L.newSetlist({ items: [L.newSetItem(s3.id), L.newSetItem('song_gone')] }), { [s3.id]: s3 });
  ok(empty.problems.length === 2 && /nothing to show/.test(empty.problems[0].text) && /no longer in the library/.test(empty.problems[1].text), 'A song with nothing to show, and a song no longer in the library, are reported as problems');
  s2.draft = 'other words, rewritten';
  ok(L.snapshotChanged(snap.snapshot.items[1], s2), 'A frozen draft that is rewritten later is flagged as changed since the show was prepared');
  s1.draft = 'rewritten draft'; s1.versions[0].text = 'changed in place';
  ok(snap.snapshot.items[0].text === '[G]v1 words', 'Later writing does not change the frozen show (not even an edited version)');
  ok(!L.snapshotChanged(snap.snapshot.items[0], s1), 'Editing only the writing draft does not count as a change to the show');
  s1.versions.push({ id: 'ver2', at: 2, label: 'New', text: 'new' }); s1.performVersionId = 'ver2';
  ok(L.snapshotChanged(snap.snapshot.items[0], s1), 'Choosing a different performance version is flagged as a change since the show was prepared');

  /* fingerprints */
  const k1 = L.songKey(s1);
  s1.updatedAt = 99; s1.verifiedKey = 'x';
  ok(L.songKey(s1) === k1, 'A song fingerprint ignores bookkeeping (save times, check marks)');
  s1.arrangements[0].capo = 3;
  ok(L.songKey(s1) !== k1, 'A song fingerprint changes with any real change (the capo)');

  /* suggestions */
  const scale = [60, 62, 64, 65, 67, 69, 71, 72, 67, 64, 60].map((m, i) => ({ midi: m, start: i * 0.5, end: i * 0.5 + 0.45 }));
  const kc = L.keyCandidates(scale);
  ok(['C', 'Am'].includes(kc.candidates[0].key), `A C major melody suggests ${kc.candidates.map((c) => c.key).join(', ')} (uncertain: ${kc.uncertain})`);
  ok(L.keyCandidates(scale.slice(0, 4)).uncertain, 'A four-note fragment is reported as uncertain, not given a key');
  ok(L.harmonicaFor('G', 2) === 'C' && L.harmonicaFor('G', 1) === 'G' && L.harmonicaFor('Dm', 3) === 'C' && L.harmonicaFor('Am', 4) === 'C' && L.harmonicaFor('A', 2) === 'D',
    'Harmonica: G in 2nd position = C harp, 1st = G harp, Dm in 3rd = C, Am in 4th = C, A in 2nd = D');
  ok(L.tapTempo([0, 500, 1000, 1500, 2000]) === 120 && L.tapTempo([0, 500]) === null, 'Tap tempo: taps half a second apart = 120 BPM (and needs at least three taps)');

  /* final-pass fixes: lengths typed into Excel, file encodings, separators, tabs, row numbers */
  const xl = L.parseDuration(0.15625); // "3:45" typed into Excel is stored as 3 hours 45 minutes
  ok(xl.value === 225 && /read as 3:45 \(minutes:seconds\)/.test(xl.note) && L.parseDuration(225 / 86400).value === 225, 'A length typed as 3:45 in Excel (stored as 3 hours 45 minutes) is read as 3:45 and the preview says so; a real 0:03:45 stays 3:45');
  const cp1252 = Buffer.from([0x54, 0x69, 0x74, 0x6c, 0x65, 0x0a, 0x43, 0x61, 0x66, 0xe9, 0x20, 0x42, 0x6c, 0x75, 0x65, 0x73]); // "Title\nCafé Blues" saved by Excel on Windows
  const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Title\nCafé Blues', 'utf16le')]);
  ok(L.decodeText(cp1252).endsWith('Café Blues') && L.decodeText(u16).endsWith('Café Blues') && L.decodeText(Buffer.from('Title\nCafé Blues')).endsWith('Café Blues'), 'Song lists saved as Windows-1252, UTF-16 or UTF-8 all keep their accents');
  const tsv = L.parseCSV('Title\tWriters\nSong A\tSmith, Jones, Lee\nSong B\tAnn, Bo\n');
  ok(tsv[1][0] === 'Song A' && tsv[1][1] === 'Smith, Jones, Lee', 'A tab-separated list with commas inside cells is split on tabs');
  const tabbed = L.chordsOverLyricsToChordPro('G\tC\tD\nDown by the river where we go');
  ok(tabbed.text === '[G]Down by [C]the rive[D]r where we go', 'Chords written above the words with tabs land where they appear on the page (tab stops of 8): ' + tabbed.text);
  const numbered = L.parseCSV('Note line\n\nTitle,Key\nSong A,G\n\nSong B,D\n');
  const nplan = L.planImport(numbered, {});
  ok(numbered[1].n === 3 && nplan.items.map((x) => x.row).join(',') === '4,6', 'Rows keep the numbers a spreadsheet shows them with, blank rows included (' + nplan.items.map((x) => x.row).join(',') + ')');

  /* reading large files piece by piece */
  const layoutOf = (bytes, size) => { const j = new L.JsonLayout(); for (let i = 0; i < bytes.length; i += size) j.feed(bytes.subarray(i, i + size)); return j.end(); };
  const rebuild = (bytes, members) => {
    const td = new TextDecoder(), txt = (a, b) => td.decode(bytes.subarray(a, b)), out = {};
    for (const m of members) out[JSON.parse(txt(m.kStart, m.kEnd))] = m.array ? m.elements.map(([a, b]) => JSON.parse(txt(a, b))) : JSON.parse(txt(m.start, m.end));
    return out;
  };
  const big = 'QUJD'.repeat(50000);
  const doc = { format: 'song-catcher', kind: 'backup', version: 2, exportedAt: 1760000000000, empty: [], nested: { a: [1, { b: '}]' }] }, n: null, t: true,
    items: [{ idea: { title: 'Quote "inside" \\ back\\slash', notes: [[0.1, 0.5, 64], [1, 2, 62]] }, audio: { data: big } }, { idea: { title: 'Café — “Ünïcode” 🎸' }, audio: { data: 'AAAA' } }, 7, 'text, with comma ] and bracket'],
    songs: [{ id: 's1', title: 'Song, with {braces}' }] };
  const bytes = new TextEncoder().encode(JSON.stringify(doc, null, 1));
  let allSame = true;
  for (const size of [1, 2, 7, 64, 4096, 1 << 22]) allSame = allSame && eq(rebuild(bytes, layoutOf(bytes, size)), doc);
  ok(allSame, 'Large files: every member and list element is found exactly, read in pieces of 1 byte up to 4 MB (escaped quotes, backslashes, accents, emoji, brackets inside text)');
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('{"a":[1,2]}')]);
  ok(eq(rebuild(bom, layoutOf(bom, 3)), { a: [1, 2] }) && eq(layoutOf(new TextEncoder().encode(' {} '), 1), []), 'A byte-order mark at the start and an empty file object are accepted');
  const bad = (t) => { try { layoutOf(typeof t === 'string' ? new TextEncoder().encode(t) : t, 5); return false; } catch (e) { return true; } };
  ok(bad(bytes.subarray(0, bytes.length - 10)) && bad(bytes.subarray(0, 300)) && bad('[1,2]') && bad('{"a":1} extra') && bad('{"a":[1,2}') && bad(fs.readFileSync(path.join(__dirname, 'mary.wav'))) && bad(''),
    'Cut-off files, lists instead of objects, extra data, mismatched brackets, a WAV file and an empty file are all refused');

  // ---------- v0.7.0: chords that could go with a captured melody ----------
  const tune = (seq, bpm, t0 = 0.3, jitter = 0) => {
    let t = t0, k = 1; const q = 60 / bpm;
    return seq.map(([m, b]) => { k = (k * 9301 + 49297) % 233280; const j = jitter * (k / 233280 - 0.5) * 2; const n = { midi: m, start: +(t + j).toFixed(3), end: +(t + j + b * q * 0.9).toFixed(3) }; t += b * q; return n; });
  };
  const MARY = [[64, 1], [62, 1], [60, 1], [62, 1], [64, 1], [64, 1], [64, 2], [62, 1], [62, 1], [62, 2], [64, 1], [67, 1], [67, 2], [64, 1], [62, 1], [60, 1], [62, 1], [64, 1], [64, 1], [64, 1], [64, 1], [62, 1], [62, 1], [64, 1], [62, 1], [60, 4]];
  const t100 = L.estimateTempo(tune(MARY, 100, 0.3, 0.02)), t72 = L.estimateTempo(tune(MARY, 72)), t140 = L.estimateTempo(tune(MARY, 140));
  ok(t100.bpm >= 98 && t100.bpm <= 102 && !t100.uncertain && t72.bpm >= 70 && t72.bpm <= 74 && t140.bpm >= 137 && t140.bpm <= 143,
    `Tempo from where notes start: ${t100.bpm} (sung at 100 with timing wobbles of ±20 ms), ${t72.bpm} (72), ${t140.bpm} (140)`);
  const free = L.estimateTempo([0, 0.7, 1.1, 2.4, 2.9, 4.6, 5.0, 6.9].map((t, i) => ({ midi: 60 + i, start: t, end: t + 0.3 })));
  ok(free.uncertain && L.estimateTempo([{ midi: 60, start: 0, end: 1 }]).bpm === null, `Free time is called a guess (${free.bpm}, fit ${free.fit}); one note has no tempo`);
  const mary = L.suggestChords(tune(MARY, 100));
  const used = [...new Set(mary.segments.map((x) => x.chord))];
  ok(mary.key === 'C' && mary.keyByEnding && mary.bpm === 100 && mary.segments.length === 8 && used.every((c) => ['C', 'F', 'G', 'Am'].includes(c)) &&
    mary.segments[0].chord === 'C' && mary.segments[7].chord === 'C' && mary.segments.every((x) => x.alts.length === 3),
    `"Mary had a little lamb": key C (it ends on C), 8 bars at 100 BPM, chords from C F G Am, starting and ending on C: ${L.chordChartText(mary.segments).replace(/\n/g, ' ')}`);
  const half = L.suggestChords(tune(MARY, 100), { key: 'C', per: 'half' });
  ok(half.segments.length === 16 && /^\| \S+ \S+ \|/.test(L.chordChartText(half.segments, 2)) && L.chordChartText(half.segments, 2).split('\n').length === 2,
    'Two chords a bar: 16 changes, written two to a bar, four bars a line');
  const inG = L.suggestChords(tune(MARY, 100), { key: 'G' });
  ok(inG.key === 'G' && inG.segments.every((x) => ['G', 'C', 'D', 'Em'].includes(x.chord)) && !inG.keyUncertain, `A chosen key is used as given: in G, ${L.chordChartText(inG.segments).replace(/\n/g, ' ')}`);
  const FOLK = [[69, 1], [72, 1], [76, 1], [74, 1], [72, 1], [71, 1], [69, 2], [64, 1], [69, 1], [72, 1], [71, 1], [69, 1], [68, 1], [69, 3]];
  const am = L.suggestChords(tune(FOLK, 90, 0), { beatsPerBar: 3 });
  ok(am.key === 'Am' && am.mode === 'minor' && am.bpm >= 88 && am.bpm <= 92 && am.segments[0].chord === 'Am' && am.segments[am.segments.length - 1].chord === 'Am' && am.segments.length === 6,
    `A minor tune in 3/4: key A minor, ${am.bpm} BPM, 6 bars from Am to Am: ${L.chordChartText(am.segments).replace(/\n/g, ' ')}`);
  const full = L.suggestChords(tune(MARY, 100), { key: 'C', style: 'full' });
  ok(full.chords.map((c) => c.name).join(' ') === 'C Dm Em F G Am' && L.suggestChords(tune(MARY, 100), { key: 'Bb' }).chords.map((c) => c.name).join(' ') === 'Bb Eb F Gm',
    'Simple chords are I IV V vi (Bb Eb F Gm in B flat, named with flats); "every chord in the key" adds ii and iii');
  const slow = L.suggestChords(tune(MARY, 100), { key: 'C', bpm: 50 });
  ok(slow.bpm === 50 && slow.segments.length === 4 && !slow.bpmUncertain && L.suggestChords([], {}).segments.length === 0,
    'A tempo typed in replaces the estimate (half as fast: 4 bars); no notes give no chords');
  const MIX = [[67, 1], [69, 1], [71, 1], [74, 1], [77, 1], [76, 1], [74, 1], [72, 1], [71, 1], [67, 1], [65, 2], [67, 4]];
  const folk = L.suggestChords(tune(MIX, 100), { key: 'G', style: 'folk' }), simpleMix = L.suggestChords(tune(MIX, 100), { key: 'G' });
  ok(folk.chords.map((c) => c.name).join(' ') === 'G C D Em F' && folk.segments.some((x) => x.chord === 'F') && !simpleMix.segments.some((x) => x.chord === 'F') && folk.segments[folk.segments.length - 1].chord === 'G',
    `Folk style adds the flat seventh chord: a G melody with F naturals gets F (${L.chordChartText(folk.segments).replace(/\n/g, ' ')}); simple chords cannot`);
  const BL = [[67, 1], [70, 1], [67, 1], [65, 1], [67, 2], [70, 2], [72, 1], [75, 1], [72, 1], [70, 1], [72, 2], [70, 2], [67, 1], [70, 1], [67, 1], [65, 1], [67, 4]];
  const bl = L.suggestChords(tune(BL, 100), { key: 'G', style: 'blues' });
  ok(bl.chords.map((c) => c.name).join(' ') === 'G7 C7 D7' && bl.segments[0].chord === 'G7' && bl.segments.some((x) => x.chord === 'C7') && bl.segments.every((x) => x.pcs.length === 4) &&
    L.suggestChords(tune(BL, 100), { key: 'Em', style: 'blues' }).chords.map((c) => c.name).join(' ') === 'Em7 Am7 Bm7',
    `Blues style uses seventh chords (four notes each), with blue notes counted as fitting: ${L.chordChartText(bl.segments).replace(/\n/g, ' ')}; in a minor key, minor sevenths`);
  ok(L.legacyKey('s1-1a2b3c') && L.legacyKey('l1-ff') && !L.legacyKey('s1-sha256-' + 'a'.repeat(64)) && !L.legacyKey('') && !L.legacyKey(undefined) && L.songKey(L.newSong({ title: 'x' })).startsWith('s1-sha256-'),
    '(v0.9.5) Marks made with the older song fingerprint are recognised, so they read "Check your copy again", not "changed"');
  { // (v0.9.2) about how many syllables a lyric line has: a writing aid, checked on common song words
    const W = { river: 2, home: 1, where: 1, willows: 2, amazing: 3, grace: 1, going: 2, tonight: 2, little: 2, loved: 1, wanted: 2, played: 1, makes: 1, horses: 2, changes: 2, whole: 1, table: 2,
      people: 2, beautiful: 3, "couldn't": 2, "don't": 1, "can’t": 1, being: 2, lying: 2, lonely: 2, lonesome: 2, homeward: 2, somebody: 3, everyone: 3, wherever: 3, wishes: 2, mountain: 2, whiskey: 2, hallelujah: 4 };
    const wrong = Object.entries(W).filter(([w, n]) => L.wordSyllables(w) !== n).map(([w, n]) => `${w} ${L.wordSyllables(w)} (not ${n})`);
    ok(!wrong.length && L.lineSyllables('Amazing grace, how sweet the sound') === 8 && L.lineSyllables("I'm going home tonight") === 6 && L.lineSyllables('Couldn’t sleep — a wink last night') === 7 && L.lineSyllables('') === 0 && L.lineSyllables('1 2 3 —') === 0,
      'Syllables: common song words counted right (silent e, -ed, -es, -le, going, couldn’t, compounds), and whole lines: Amazing grace, how sweet the sound = 8' + (wrong.length ? '; wrong: ' + wrong.join(', ') : ''));
  }
  { // (v0.9.2, from the review) the folk style's minor v-to-i pull stays in Folk: "Every chord" in a minor key is as it was in v0.8.2
    const mn = [[68, 0, 0.54], [65, 0.6, 1.14], [60, 1.2, 1.74], [61, 1.8, 2.34], [60, 2.4, 2.94], [65, 3, 3.54], [63, 3.6, 4.14], [63, 4.2, 4.74], [58, 4.8, 6]].map(([midi, start, end]) => ({ midi, start, end }));
    const seq = (style) => L.suggestChords(mn, { style, bpm: 100, beatsPerBar: 2 }).segments.map((x) => x.chord).join(' ');
    ok(seq('full') === 'Fm F F Ebm Bbm' && seq('folk') === 'Fm Bbm Fm Ebm Bbm', `In B flat minor, Every chord gives ${seq('full')} (as v0.8.2 did); only Folk leans on the minor v going home: ${seq('folk')}`);
  }
  { // (SONG WRITERv1) the same melody under four moods, tempo choices, and what does not change
    const prog = (r) => Object.fromEntries(r.moods.map((m) => [m.id, m.progression]));
    const styles = ['simple', 'full', 'folk', 'blues'].map((st) => L.suggestChords(tune(MARY, 100), { key: 'C', style: st }).segments.map((x) => x.chord).join(' '));
    ok(styles.join(' / ') === ['simple', 'full', 'folk', 'blues'].map((st) => L.suggestChords(tune(MARY, 100), { key: 'C', style: st, mood: '' }).segments.map((x) => x.chord).join(' ')).join(' / ') && L.suggestChords(tune(MARY, 100), { mood: 'nonsense' }).mood === '',
      'Without a mood (or with an unknown one) the four chord styles give exactly what they gave before: ' + styles.join(' / '));
    const m = L.moodArrangements(tune(MARY, 100)), mp = prog(m);
    const inKey = (p, ok2) => p.split(' ').every((c) => ok2.includes(c));
    ok(m.key === 'C' && m.bpm === 100 && m.distinct === 4 && m.moods.map((x) => x.id).join(' ') === 'warm melancholy dark americana' && m.moods.every((x) => x.segments.length === 8 && x.segments[0].start === m.moods[0].segments[0].start) &&
      inKey(mp.warm, ['C', 'Dm', 'F', 'G', 'Am']) && mp.warm.endsWith('C') && /Am/.test(mp.melancholy) && mp.melancholy.endsWith('Am') && /Bb|Fm|Ab/.test(mp.dark) && /F|Bb/.test(mp.americana) && mp.americana.endsWith('C') && !m.note,
      `Four moods, four different progressions for "Mary", same key, tempo and bars: ${Object.entries(mp).map(([k, v]) => k + ': ' + v).join(' | ')}`);
    const bbIn = L.suggestChords(tune(MARY, 100), { key: 'C', mood: 'dark' }).segments.filter((x) => x.chord === 'Bb');
    ok(bbIn.length && bbIn.every((x) => x.roman === 'bVII' && x.fit >= 0.75) && !L.suggestChords(tune(MARY, 100), { key: 'C', mood: 'dark' }).segments.some((x) => x.chord === 'A#'),
      `A borrowed chord is spelled as it is read (B♭ in C, not A#) and goes only where most of the bar's melody is in it (fit ${bbIn.map((x) => x.fit).join(', ')})`);
    const ARP = [[60, 1], [64, 1], [67, 1], [72, 1], [65, 1], [69, 1], [72, 1], [77, 1], [67, 1], [71, 1], [74, 1], [79, 1], [72, 1], [67, 1], [64, 1], [60, 1]];
    const arp = L.moodArrangements(tune(ARP, 100));
    ok(arp.distinct === 1 && arp.moods.every((x) => x.progression === 'C F G C') && /spells out these chords/.test(arp.note),
      `A melody that spells out its chords (C E G C, F A C F, G B D G, C G E C) rightly gets the same chords in every mood, and says why: ${arp.moods[0].progression}`);
    const G7 = L.moodArrangements(tune(MARY.map(([n, b]) => [n + 7, b]), 100)), C7 = prog(m);
    const up = (c) => { const r = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']; const mm = /^([A-G][#b]?)(.*)$/.exec(c); const fl = { 'C#': 'Db', Db: 'C#', 'D#': 'Eb', 'F#': 'F#', 'G#': 'Ab', 'A#': 'Bb' }; const i = r.indexOf(fl[mm[1]] && !r.includes(mm[1]) ? fl[mm[1]] : mm[1]); return r[(i + 7) % 12] + mm[2]; };
    ok(G7.key === 'G' && G7.moods.every((x) => x.progression === C7[x.id].split(' ').map(up).join(' ')),
      `Moved up a fifth, the melody gets the same moods moved up a fifth (dark in G: ${prog(G7).dark})`);
    const FOLKm = L.moodArrangements(tune(FOLK, 90, 0), { beatsPerBar: 3 });
    ok(FOLKm.key === 'Am' && FOLKm.moods.every((x) => x.progression.startsWith('Am') && x.progression.endsWith('Am')) && FOLKm.distinct >= 3 && /Some moods agree/.test(FOLKm.note),
      `A minor tune: every mood starts and ends at home on Am, ${FOLKm.distinct} different progressions, and it says where they agree: ${Object.entries(prog(FOLKm)).map(([k, v]) => k + ': ' + v).join(' | ')}`);
    const chosen = L.moodArrangements(tune(MARY, 100), { key: 'G', bpm: 50 });
    ok(chosen.key === 'G' && chosen.moods.every((x) => x.segments.length === 4) && L.suggestChords(tune(MARY, 100), { key: 'G', bpm: 50, mood: 'dark' }).bpm === 50,
      'A key and tempo you choose are kept by every mood (in G at 50 BPM: 4 bars each)');
    const CHROM = Array.from({ length: 24 }, (_, i) => [60 + (i % 12), 1]), ch = L.suggestChords(tune(CHROM, 100)), chm = L.moodArrangements(tune(CHROM, 100));
    ok(ch.keyUncertain && chm.moods.every((x) => x.segments.length === ch.segments.length && x.segments.every((s2) => s2.chord)),
      `A chromatic run is called uncertain about its key (${ch.key}, others fit too), and every mood still gives one chord per bar without failing`);
    const rep = L.moodArrangements(tune(Array.from({ length: 16 }, () => [64, 1]), 100));
    ok(rep.moods.every((x) => x.segments.length === 4 && x.segments.every((s2) => s2.pcs.includes(4))) && rep.distinct >= 2,
      `One note sung sixteen times: every chord in every mood contains that note (${Object.values(prog(rep)).join(' | ')})`);
    const three = L.moodArrangements(tune([[60, 1], [62, 1], [64, 1]], 100)), none = L.moodArrangements([]);
    ok(three.moods.length === 0 && /few more notes/.test(three.note) && none.moods.length === 0 && none.note === 'No notes yet.', 'Three notes or none: no moods, and it says so');
    const pickN = tune([[67, 1], [72, 2], [76, 1], [74, 1], [72, 4], [67, 1], [72, 2], [76, 1], [79, 1], [77, 4]], 100, 1.8);
    const pm = L.moodArrangements(pickN, { key: 'C', bpm: 100, beatsPerBar: 4, origin: 0 });
    ok(pm.moods.every((x) => x.segments[0].start === 0 && x.segments[1].start === 2.4), 'With the beat that was sung to, a pickup stays a pickup in every mood (bar 2 starts at 2.4 s)');
    const longN = []; for (let k = 0; k < 18; k++) longN.push(...MARY);
    const ln = tune(longN, 100); const t0 = Date.now(); const lm = L.moodArrangements(ln); const ms = Date.now() - t0;
    ok(ln[ln.length - 1].end > 240 && lm.moods.every((x) => x.segments.length === 144) && ms < 3000, `A melody almost six minutes long (${ln.length} notes): four moods of 144 bars in ${ms} ms`);
    // tempo choices
    const tc = L.tempoChoices(tune(MARY, 100)), tr = L.tempoChoices(tune(MARY, 100), { bpm: 96, beats: 4 });
    ok(tc.bpm === 100 && !tc.free && /measured from the notes/.test(tc.words) && tc.choices.map((c) => c.label + ' ' + c.bpm).join(', ') === 'Measured 100, Half-time 50, Double-time 200',
      `Tempo in words: "${tc.words}", with half-time and double-time to choose`);
    ok(tr.bpm === 96 && tr.recorded && tr.choices[0].label === 'Recorded beat' && /sang to/.test(tr.words), `The beat sung to while recording is the tempo: "${tr.words}"`);
    const fast = L.tempoChoices(tune(MARY, 140)), slowT = L.tempoChoices([{ midi: 60, start: 0, end: 1 }, { midi: 62, start: 1.9, end: 2.5 }, { midi: 64, start: 3.8, end: 4.5 }, { midi: 65, start: 5.7, end: 6.2 }, { midi: 67, start: 7.6, end: 8 }]);
    ok(!fast.choices.some((c) => c.label === 'Double-time') && fast.choices.every((c) => c.bpm >= 30 && c.bpm <= 260) && slowT.choices.every((c) => c.bpm >= 30 && c.bpm <= 260),
      `Half-time and double-time are offered only between 30 and 260 BPM (at 140: ${fast.choices.map((c) => c.label + ' ' + c.bpm).join(', ')}; slow: ${slowT.choices.map((c) => c.label + ' ' + c.bpm).join(', ')})`);
    const amb = L.tempoChoices(tune(MARY, 50));
    ok(amb.choices.some((c) => c.bpm === 50) && amb.choices.some((c) => c.bpm === 100), `Sung at 50 BPM, it may be heard at ${amb.bpm}: both 50 and 100 are among the choices (${amb.choices.map((c) => c.bpm).join(', ')})`);
    const freeT = L.tempoChoices([0, 0.7, 1.1, 2.4, 2.9, 4.6, 5.0, 6.9].map((t, i) => ({ midi: 60 + (i % 3) * 2, start: t, end: t + 0.3 }))), noT = L.tempoChoices([]);
    ok(freeT.free && /free time/.test(freeT.words) && /only a guide/.test(freeT.words) && noT.bpm === null && noT.free && noT.choices.length === 0,
      `Free time is not called a steady beat: "${freeT.words}"; no notes: "${noT.words}"`);
    const rub = L.tempoChoices(tune(MARY, 100, 0.3, 0.06));
    ok(rub.bpm >= 95 && rub.bpm <= 105, `Rubato (±60 ms wobble) still finds about 100 BPM (${rub.bpm}): "${rub.words}"`);
    const before = JSON.stringify(tune(MARY, 100)), notesT = tune(MARY, 100);
    L.moodArrangements(notesT, { bpm: 200 }); L.tempoChoices(notesT); L.suggestChords(notesT, { mood: 'dark', bpm: 50 });
    ok(JSON.stringify(notesT) === before, 'Moods and tempo choices never change the notes they are given');
    const vr = (ms) => L.vocalRange(ms.map((m) => ({ midi: m })));
    ok(vr([]) === null && vr([64]).words === 'E4, one note' && vr([60, 67]).words === 'C4 to G4, a 5th (7 semitones)' && vr([40, 52]).words === 'E2 to E3, an octave (12 semitones)' &&
      vr([28, 57, 96]).words === 'E1 to C7, 5 octaves and a minor 6th (68 semitones)' && vr([96, 28, 57]).low === 28 && vr([24, 108]).words === 'C1 to C8, 7 octaves (84 semitones)',
      'The range of the notes in plain words, lowest to highest, from C1 to C8: ' + vr([28, 57, 96]).words);
  }
  const chordTones = mary.segments.every((x) => x.pcs.length === 3 && x.fit >= 0 && x.fit <= 1);
  ok(chordTones, 'Each bar says which notes the chord has and how much of the melody in that bar belongs to it');

  // ---------- v0.7.0: chord shapes ----------
  const sh = (n, t) => { const x = L.chordShape(n, t); return x ? x.frets.map((f) => (f < 0 ? 'x' : f)).join('') : 'none'; };
  ok(['C', 'G', 'D', 'A', 'E', 'Am', 'Em', 'Dm', 'G7', 'D7', 'Cmaj7'].map((n) => sh(n)).join(' ') === 'x32010 320003 xx0232 x02220 022100 x02210 022000 xx0231 320001 xx0212 x32000',
    'Standard tuning: the open shapes everyone learns (C x32010, G 320003, D xx0232 …)');
  const bm = L.chordShape('Bm'), fsm = L.chordShape('F#m'), bb = L.chordShape('Bb'), cs = L.chordShape('C#m');
  ok(sh('Bm') === 'x24432' && bm.barre.fret === 2 && bm.barre.from === 1 && sh('F#m') === '244222' && fsm.barre.from === 0 && sh('Bb') === 'x13331' && cs.base === 4 && sh('F') === '133211' && L.chordShape('F').barre.fret === 1,
    `Other chords use the E-shape and A-shape barres, the lower one on the neck (Bm x24432, F#m 244222, Bb x13331, C#m from the 4th fret, F 133211)`);
  const tones = (n, t) => { t = t || L.TUNINGS.standard.strings; const x = L.chordShape(n, t); return x && x.frets.map((f, i) => (f < 0 ? null : (t[i] + f) % 12)).filter((v) => v != null); };
  const DG = L.TUNINGS.dadgad.strings, OG = L.TUNINGS.openG.strings;
  const dTones = tones('D', DG), gTones = tones('G', OG), bmTones = tones('Bm', DG);
  ok(dTones && dTones[0] === 2 && [2, 6, 9].every((pc) => dTones.includes(pc)) && dTones.every((pc) => [2, 6, 9].includes(pc)) &&
    sh('G', OG) === 'x00000' && bmTones[0] === 11 && [11, 2].every((pc) => bmTones.includes(pc)) && bmTones.every((pc) => [11, 2, 6].includes(pc)),
    `Other tunings get a worked-out shape with the root lowest, the root and third (the fifth may be left out) and nothing outside the chord: DADGAD D ${sh('D', DG)}, Bm ${sh('Bm', DG)}; open G: G ${sh('G', OG)}`);
  const slash = tones('D/F#'), sev = L.chordShape('Cm7b5'), weird = L.chordShape('Gfoo');
  ok(slash[0] === 6 && sh('G/B')[0] === 'x' && sev && [0, 3, 6, 10].every((pc) => tones('Cm7b5', L.TUNINGS.standard.strings).includes(pc)) && weird === null && L.chordShape('Chorus') === null,
    `Slash chords put their bass lowest (D/F# ${sh('D/F#')}); a half-diminished chord is found (${sh('Cm7b5')}); words that are not chords get nothing`);
  const svg = L.chordDiagram(L.chordShape('Bm'));
  ok(/^<svg class="chord-svg"/.test(svg) && /aria-label="Bm: x 2 4 4 3 2"/.test(svg) && (svg.match(/<rect /g) || []).length === 1 && /×/.test(svg) && !/fr</.test(svg) && /4fr/.test(L.chordDiagram(L.chordShape('C#m'))),
    'A diagram is plain SVG: a label to read aloud, × for a string not played, the barre, and the starting fret when it is not the first');
  ok(L.chartChords('{c: Verse}\n[G]Down the [C]road\n[D7]x [G]y\n[Chorus]\n[N.C.]stop', 0).join(' ') === 'G C D7' && L.chartChords('[G]a [Em]b', -2, true).join(' ') === 'F Dm',
    'The chords of a chart in order, once each, moved for a capo when the chart has the sounding chords');

  const dadd9 = L.chordShape('Dadd9'), fc = L.chordShape('F/C');
  ok(sh('Dadd9') === 'x54230' && [2, 6, 9, 4].every((pc) => tones('Dadd9').includes(pc)) && fc.barre && fc.barre.from === 4 && L.chordShape('F').barre.from === 0 && !L.chordShape('A').barre,
    'Dadd9 has its F# (x54230); F/C bars only the two strings at the first fret; A needs no barre');
  // ---------- v0.7.0: sheet music (MusicXML) ----------
  const balanced = (x) => { const st = []; for (const m of x.replace(/<\?[^>]*\?>|<!DOCTYPE[^>]*>/g, '').matchAll(/<(\/?)([a-z][\w-]*)[^>]*?(\/?)>/g)) { if (m[3]) continue; if (!m[1]) st.push(m[2]); else if (st.pop() !== m[2]) return false; } return st.length === 0; };
  const barsOk = (x, perBar) => [...x.matchAll(/<measure number="\d+">([\s\S]*?)<\/measure>/g)].every((m) => [...m[1].matchAll(/<note>[\s\S]*?<duration>(\d+)<\/duration>/g)].reduce((a, d) => a + +d[1], 0) === perBar);
  const mx = L.musicXML(tune(MARY, 100), { title: 'Mary & <test>', bpm: 100, beatsPerBar: 4, key: 'C', chords: mary.segments });
  ok(balanced(mx.xml) && mx.measures === 8 && mx.notes === 26 && barsOk(mx.xml, 16) && /<work-title>Mary &amp; &lt;test&gt;<\/work-title>/.test(mx.xml) && /<fifths>0<\/fifths>/.test(mx.xml) && /<per-minute>100<\/per-minute>/.test(mx.xml) && (mx.xml.match(/<harmony>/g) || []).length === 8,
    `"Mary had a little lamb" as sheet music: well-formed MusicXML, 8 bars of 4/4 that each add up, all 26 notes, the title made safe, C major, 100 BPM, a chord symbol per bar`);
  const held = L.musicXML([{ midi: 67, start: 0, end: 0.6 * 3 }, { midi: 69, start: 0.6 * 3, end: 0.6 * 6 }], { bpm: 100, beatsPerBar: 4, key: 'G' });
  ok(barsOk(held.xml, 16) && /<tie type="start"\/>/.test(held.xml) && /<tie type="stop"\/>/.test(held.xml) && held.measures === 2 && /<fifths>1<\/fifths>/.test(held.xml),
    'A note held across the bar line is tied into the next bar; G major has one sharp');
  const fl = L.musicXML([{ midi: 70, start: 0, end: 0.5 }, { midi: 63, start: 0.6, end: 1.1 }, { midi: 65, start: 1.2, end: 1.7 }, { midi: 70, start: 1.8, end: 2.4 }], { bpm: 100, beatsPerBar: 3, key: 'Bb', chords: [{ start: 0, chord: 'Bb' }, { start: 0.6, chord: 'Ebmaj7' }, { start: 1.2, chord: 'F7/A' }] });
  ok(/<step>B<\/step><alter>-1<\/alter>/.test(fl.xml) && /<step>E<\/step><alter>-1<\/alter>/.test(fl.xml) && /<fifths>-2<\/fifths>/.test(fl.xml) && /<beats>3<\/beats>/.test(fl.xml) && barsOk(fl.xml, 12) &&
    /<kind text="maj7">major-seventh<\/kind>/.test(fl.xml) && /<kind text="7">dominant<\/kind><bass><bass-step>A<\/bass-step><\/bass>/.test(fl.xml),
    'In B flat the notes are spelled with flats (Bb, Eb), bars of 3/4, and chord symbols keep their kind and bass (Ebmaj7, F7/A)');
  // a known beat (sung to while recording): a pickup on beat 4 stays a pickup, in the chords and in the sheet music
  const pick = tune([[67, 1], [72, 2], [76, 1], [74, 1], [72, 4]], 100, 1.8); // G on beat 4, then the tune from bar 2
  const withBeat = L.suggestChords(pick, { key: 'C', bpm: 100, beatsPerBar: 4, origin: 0 }), noBeat = L.suggestChords(pick, { key: 'C', bpm: 100, beatsPerBar: 4 });
  const pmx = L.musicXML(pick, { bpm: 100, beatsPerBar: 4, key: 'C', origin: 0 });
  const firstBar = (/<measure number="1">([\s\S]*?)<\/measure>/.exec(pmx.xml) || [])[1] || '';
  ok(withBeat.segments[0].start === 0 && withBeat.segments[1].start === 2.4 && noBeat.segments[0].start === 1.8 && /<rest\/><duration>12<\/duration>/.test(firstBar) && /<step>G<\/step>/.test(firstBar) && barsOk(pmx.xml, 16),
    'With the beat that was sung to, bars count from the start of the recording: a pickup on beat 4 is the end of bar 1 (three beats of rest, then G), not the start of a bar');
  const gap = L.musicXML([{ midi: 60, start: 0, end: 0.3 }, { midi: 62, start: 1.2, end: 1.5 }], { bpm: 100, beatsPerBar: 4 });
  ok(/<rest\/>/.test(gap.xml) && barsOk(gap.xml, 16) && L.musicXML([], {}).measures === 1, 'Gaps become rests; no notes give one empty bar');

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
