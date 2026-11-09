const SC = require('../song-catcher/detect.js');
const { voice, SR } = require('./synth.js');
const name = (ns) => ns.map((n) => SC.midiName(n.midi)).join(' ');
let fails = 0;
async function check(label, x, expect, extra) {
  const t0 = Date.now();
  const r = await SC.analyze(x, SR, {});
  const got = name(r.notes);
  const ok = got === expect;
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  (${Date.now() - t0} ms, tuning ${r.tuningCents}c)\n      expected: ${expect}\n      got:      ${got}`);
  if (extra) extra(r);
  return r;
}
(async () => {
  const s = (midi, dur, o = {}) => Object.assign({ midi, dur, gap: 0.08 }, o);
  await check('Scale C4-G4 with gaps', voice([s(60, .4), s(62, .4), s(64, .4), s(65, .4), s(67, .6)]), 'C4 D4 E4 F4 G4');
  await check('Legato steps, no gaps', voice([s(57, .35, { gap: 0 }), s(59, .35, { gap: 0 }), s(60, .35, { gap: 0 }), s(62, .5, { gap: 0 })]), 'A3 B3 C4 D4');
  await check('Repeated note, loudness dips only', voice([s(64, 1.2, { gap: 0, dip: [0.4, 0.8] })]), 'E4 E4 E4');
  await check('Wide vibrato held A3', voice([s(57, 1.6, { vib: 0.45 })]), 'A3');
  await check('Slide C4 -> E4 then held', voice([s(60, 0.6, { gap: 0, slideTo: 64, slideDur: 0.15 }), s(64, 0.6)]), 'C4 E4');
  await check('Singer 30 cents sharp', voice([s(62, .4, { cents: 30 }), s(64, .4, { cents: 30 }), s(66, .4, { cents: 30 }), s(67, .5, { cents: 30 })]), 'D4 E4 F#4 G4',
    (r) => console.log('      tuning offset reported:', r.tuningCents));
  await check('Low male phrase', voice([s(45, .4), s(48, .4), s(50, .4), s(52, .6)]), 'A2 C3 D3 E3');
  const wh = await check('Whistle (pure tone, high)', voice([s(84, .3), s(86, .3), s(88, .3), s(91, .5)], { harm: [1] }), 'C6 D6 E6 G6');
  console.log('      octave shift chosen for whistle:', SC.chooseOctaveShift(wh.notes.map((n) => n.midi)));
  await check('Background noise (SNR ~18 dB)', voice([s(60, .4), s(64, .4), s(67, .4), s(72, .6)], { noise: 0.03 }), 'C4 E4 G4 C5');
  await check('Quiet hum (amp 0.15)', voice([s(55, .4, { amp: .15 }), s(57, .4, { amp: .15 }), s(59, .6, { amp: .15 })], { harm: [1, .3, .1] }), 'G3 A3 B3');
  // fingering
  const melody = [64, 66, 67, 69, 71, 69, 67, 66, 64];
  const tab = SC.fingerTab(melody);
  console.log('Tab for E4 F#4 G4 A4 B4 A4 G4 F#4 E4:', tab.map((p) => p ? `${SC.STRING_LABELS[p.s]}${p.f}` : '?').join(' '));
  const low = SC.fingerTab([40, 43, 45, 47, 48]);
  console.log('Tab for E2 G2 A2 B2 C3:', low.map((p) => p ? `${SC.STRING_LABELS[p.s]}${p.f}` : '?').join(' '));
  const mid = SC.midiFile([{ start: 0, end: .5, midi: 60 }, { start: .5, end: 1, midi: 64 }]);
  console.log('MIDI bytes:', mid.length, 'header ok:', String.fromCharCode(...mid.slice(0, 4)) === 'MThd');
  console.log(SC.textTab([{ midi: 64 }, { midi: 67 }, { midi: 69 }], SC.fingerTab([64, 67, 69]), 0));
  // merge keeping edits
  const old = [{ start: 0, end: .5, midi: 61, edited: true }, { start: .6, end: 1, midi: 62, edited: false }];
  const fresh = [{ start: 0, end: .5, midi: 60 }, { start: .6, end: 1, midi: 63 }];
  const merged = SC.mergeKeepingEdits(fresh, old);
  const okm = merged.length === 2 && merged[0].midi === 61 && merged[1].midi === 63;
  if (!okm) fails++;
  console.log(`${okm ? 'PASS' : 'FAIL'}  Re-analysis keeps edited notes`);
  // speed
  const long = voice(Array.from({ length: 60 }, (_, i) => s(55 + (i % 8), 0.5)));
  const t0 = Date.now(); await SC.analyze(long, SR, {}); console.log(`Speed: ${(long.length / SR).toFixed(0)} s of audio analysed in ${Date.now() - t0} ms`);
  // Which notes the tab cannot show, and why (v0.6.4: one 24-fret range for fingering, range checks and drawing)
  const ok = (c, m) => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); };
  const at = (ms) => SC.fingerTab(ms).map((p) => p ? SC.STRING_LABELS[p.s] + p.f : '?').join(' ');
  ok(SC.MAX_FRET === 24 && at([88]) === 'e24' && at([76 + 12]) === 'e24' && at([52 - 12]) === 'E0' && at([64 + 12]) === 'e12',
    `One fret range, 24 frets: E5 up an octave (E6) is the high E string's 24th fret; E3 down an octave (E2) the open low E; E4 up an octave (E5) fret 12`);
  ok(at([28]) === '?' && SC.noteReach(40, -1).below && SC.midiName(SC.noteReach(40, -1).target) === 'E1' && SC.noteReach(40, -1).settings.join() === '0,1,2',
    'E2 down an octave (E1) is below the open low E string: it stays ?, and the settings that would place it are named, nearest first');
  ok(at([81, 83, 84, 86, 88]) === 'e17 e19 e20 e22 e24' && at([64, 62, 60, 62, 64, 64].map((m) => m + 24)) === 'e24 e22 e20 e22 e24 e24',
    `Frets 16 to 24 are used when a melody needs them: A5 B5 C6 D6 E6 → ${at([81, 83, 84, 86, 88])}; E4 D4 C4 D4 E4 E4 two octaves up → ${at([88, 86, 84, 86, 88, 88])}`);
  {
    // A melody that fits within 15 frets is fingered, and gets the automatic octave, exactly as before v0.6.4.
    let seed = 7, same = 0, sameAuto = 0, n = 0;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let t = 0; t < 3000; t++) {
      const len = 4 + Math.floor(rnd() * 20), lo = 40 + Math.floor(rnd() * 30), span = 3 + Math.floor(rnd() * 16);
      const mel = Array.from({ length: len }, () => Math.min(79, lo + Math.floor(rnd() * span)));
      n++;
      if (JSON.stringify(SC.fingerTab(mel)) === JSON.stringify(SC.fingerTab(mel, SC.STANDARD_TUNING, 15))) same++;
      const sung = mel.map((m) => m + 12 * Math.floor(rnd() * 3)); // up to two octaves higher, as hummed or whistled
      const old = SC.chooseOctaveShift(sung, SC.STANDARD_TUNING, 15);
      const fitsBefore = sung.every((m) => SC.positions(m + 12 * old, SC.STANDARD_TUNING, 15).length);
      if (!fitsBefore || SC.chooseOctaveShift(sung) === old) sameAuto++;
    }
    ok(same === n && sameAuto === n, `In ${n} random melodies that fit within 15 frets, the fingering is unchanged in ${same} and the automatic octave in ${sameAuto}: higher frets are used only when needed`);
  }
  // v0.6.5: the number of notes placed comes first, absolutely (GPT's reproduction of a v0.6.4 defect)
  const six = [40, 80, 81, 82, 83, 84]; // E2 G#5 A5 A#5 B5 C6: all six have positions as sung
  ok(SC.chooseOctaveShift(six) === 0 && at(six) === 'E0 e16 e17 e18 e19 e20',
    `E2 G#5 A5 A#5 B5 C6: Automatic keeps them as sung with six positions (${at(six)}); v0.6.4 chose two octaves lower and lost E2`);
  {
    let seed = 3, lost = 0, n = 0;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let t = 0; t < 20000; t++) {
      const len = 1 + Math.floor(rnd() * 24), lo = 28 + Math.floor(rnd() * 80), span = Math.floor(rnd() * 40);
      const mel = Array.from({ length: len }, () => Math.min(108, lo + Math.floor(rnd() * (span + 1))));
      n++;
      const k = SC.chooseOctaveShift(mel), placed = SC.fingerTab(mel.map((m) => m + 12 * k)).filter(Boolean).length;
      if (placed !== SC.octaveOptions(mel).best) lost++;
    }
    ok(lost === 0, `In ${n} random melodies (E1 to C8, 1 to 24 notes), Automatic always places as many notes as the best setting can (${lost} lost one)`);
  }
  const mary = [64, 62, 60, 62, 64, 64], mo = SC.octaveOptions(mary);
  ok(mo.all && mo.options.filter((o) => !o.available).map((o) => o.k).join() === '-2' && mo.options.find((o) => o.k === -2).below.join() === '1,2,3' &&
    SC.fitShift(mary, -2) === -1 && SC.fitShift(mary, 2) === 2 && SC.fitShift(mary, 0) === 0,
    'Every setting is judged against the whole melody: for E4 D4 C4 D4 E4 E4 only two octaves lower loses notes (D4 C4 D4), and fitting from there picks the nearest setting that places all of them');
  const wide = SC.rangeConflict([40, 96]), ends = SC.rangeConflict([60, 104]), wo = SC.octaveOptions([40, 96, 64]);
  ok(wide.tooWide && !wo.all && wo.best === 2 && ends.lowNeeds === -1 && ends.highAllows === -2 && !ends.tooWide && !SC.octaveOptions([60, 104]).all,
    'When no one setting fits: E2 to C7 is wider than the guitar; C4 to G#7 fits its span, but C4 needs a setting no lower than one octave down and G#7 one no higher than two octaves down');
  // v0.7.0: other tunings and a capo
  const dg = SC.guitarSetup([38, 45, 50, 55, 57, 62], 2), dm = [64, 62, 60, 62, 64, 64];
  const df = SC.fingerTab(dm, dg.tuning, dg.maxFret, dg.comfort).map((p) => p ? SC.stringLabels(dg.open)[p.s] + p.f : '?').join(' ');
  ok(dg.tuning.join() === '40,47,52,57,59,64' && dg.maxFret === 22 && dg.comfort === 13 && SC.stringLabels(dg.open).join(' ') === 'D A D G A d' && df === 'd0 A3 G3 A3 d0 d0',
    `DADGAD with capo 2: the strings start two frets up, frets count from the capo, 22 frets remain above it (${df})`);
  ok(SC.stringLabels([39, 44, 49, 54, 58, 63], true).join(' ') === 'Eb Ab Db Gb Bb eb' && SC.lowEnd(SC.guitarSetup([38, 45, 50, 55, 59, 64], 0)) === 'the open low D string' &&
    SC.lowEnd(SC.guitarSetup(undefined, 3)) === 'the low E string at the capo' && SC.highEnd(SC.guitarSetup([38, 43, 50, 55, 59, 62], 0)) === 'the 24th fret of the high D string',
    'String names and range words follow the tuning: half step down in flats, Drop D low D, a capo, Open G high D');
  const dt = SC.textTab([{ midi: 64 }, { midi: 40 }], SC.fingerTab([64, 40], dg.tuning, dg.maxFret, dg.comfort), 0, Object.assign(dg, { label: 'DADGAD' }));
  ok(/^DADGAD\nCapo 2: fret numbers count from the capo\.\n/.test(dt) && !/\? = not playable/.test(dt) && /\nD\|---0/.test(dt),
    'The text tab names the tuning and capo; E2 is playable there (the low D string at capo 2 is E2), so there is no ?');
  ok(SC.chooseOctaveShift([40, 80, 81, 82, 83, 84], dg.tuning, dg.maxFret, dg.comfort) === 0 && SC.octaveOptions([38], dg.tuning, dg.maxFret).options.find((o) => o.k === 0).below.join() === '0',
    'With a capo the whole-melody rules still hold: E2 to C6 fits as sung on DADGAD capo 2; D2 is below it');
  {
    // with two-letter string names (Eb, Bb) the note names still sit over their frets
    const hg = Object.assign(SC.guitarSetup([39, 44, 49, 54, 58, 63], 0), { label: 'Half step down', flats: true });
    const ht = SC.textTab([{ midi: 63 }, { midi: 61 }], SC.fingerTab([63, 61], hg.tuning, hg.maxFret, hg.comfort), 0, hg).split('\n');
    const nameLine = ht[ht.indexOf('Sung notes:') + 1], top = ht.find((l) => l.startsWith('eb|')), bb = ht.find((l) => l.startsWith('Bb|'));
    ok(nameLine.indexOf('D#4') === top.indexOf('0') && nameLine.indexOf('C#4') === bb.indexOf('3'), `Half step down: note names line up with their frets\n${nameLine}\n${top}\n${bb}`);
  }
  const whistle = [96, 98, 100, 101, 103, 104]; // C7 D7 E7 F7 G7 G#7
  const w2 = SC.tabRange(whistle, -2);
  ok(w2.out.length === 0 && SC.midiName(w2.high) === 'E8' && SC.fingerTab(whistle.map((m) => m - 24)).every(Boolean) && SC.chooseOctaveShift(whistle) === -2,
    'Whistles up to G#7 (the highest detection reads) now fit two octaves down, which reaches sung notes up to E8');
  const mixed = [60, 64, 67, 98, 100]; // a sung C4 E4 G4, then a whistled D7 E7
  const km = SC.chooseOctaveShift(mixed), wm = SC.tabRange(mixed, km), w0 = SC.tabRange(mixed, 0);
  ok(km === -1 && wm.out.length === 0 && w0.out.join() === '3,4' && w0.others.join() === '-1,-2',
    `Mixed melody: the automatic setting (one octave down) places every note; as sung, the two whistled notes are named and the settings that would place them listed nearest first (${JSON.stringify(w0)})`);
  ok(SC.tabRange([60, 64, 67], 0).out.length === 0 && SC.tabRange([60, 64, 67], 0).others.length === 0, 'Notes within reach report nothing');
  const tt = SC.textTab([{ midi: 62 }, { midi: 60 }, { midi: 64 }], SC.fingerTab([38, 36, 40]), -2);
  ok(/e\|\?--\?/.test(tt) && /E\|------0/.test(tt) && /\? = not playable in standard tuning within 24 frets at this octave setting: D4 would be D2, below the open low E string \(E2\); C4 would be C2, below the open low E string \(E2\)\. The notes themselves are unchanged\./.test(tt),
    'The text tab keeps a column for each note and explains every ? at the bottom');

  {
    // (v0.9.2) fingering preferences. Every style places the same notes, each at its own pitch; "No open
    // strings" uses one only for a note with no fretted place; "Stay in one place" keeps the hand within
    // a smaller stretch of the neck than the default, with fewer moves; the default is unchanged.
    let seed = 99, same = true, pitch = true, closedOk = true, spanPos = 0, spanEasy = 0, shiftPos = 0, shiftEasy = 0;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const span = (fr) => { const f = fr.filter((p) => p && p.f > 0).map((p) => p.f); return f.length ? Math.max(...f) - Math.min(...f) : 0; };
    const shifts = (fr) => { const f = fr.filter((p) => p && p.f > 0).map((p) => p.f); let c = 0; for (let i = 1; i < f.length; i++) if (Math.abs(f[i] - f[i - 1]) > 3) c++; return c; };
    for (let t = 0; t < 2000; t++) {
      const len = 6 + Math.floor(rnd() * 10); let m = 52 + Math.floor(rnd() * 20); const ms = [];
      for (let i = 0; i < len; i++) { m = Math.max(36, Math.min(92, m + Math.floor(rnd() * 9) - 4)); ms.push(m); }
      const e = SC.fingerTab(ms), by = SC.FINGERINGS.map((st) => SC.fingerTab(ms, undefined, undefined, undefined, st));
      if (JSON.stringify(by[0]) !== JSON.stringify(e)) same = false;
      for (const fr of by) fr.forEach((p, i) => { if (!!p !== !!e[i] || (p && SC.STANDARD_TUNING[p.s] + p.f !== ms[i])) pitch = false; });
      by[2].forEach((p, i) => { if (p && p.f === 0 && SC.positions(ms[i], SC.STANDARD_TUNING, SC.MAX_FRET).some((q) => q.f > 0)) closedOk = false; });
      spanEasy += span(e); spanPos += span(by[1]); shiftEasy += shifts(e); shiftPos += shifts(by[1]);
    }
    ok(same && pitch && closedOk && spanPos < spanEasy * 0.8 && shiftPos < shiftEasy,
      `Fingering preferences on 2,000 random melodies: the same notes placed at their own pitch in every style; no open string where a fretted place exists; one position spans ${(spanPos / 2000).toFixed(1)} frets on average (the default ${(spanEasy / 2000).toFixed(1)}), with ${shiftPos} hand moves (the default ${shiftEasy})`);
    const at = (ms, st) => SC.fingerTab(ms, undefined, undefined, undefined, st).map((p) => SC.STRING_LABELS[p.s] + p.f).join(' ');
    const edc = [64, 62, 60, 62, 64, 64], gScale = [55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72];
    ok(at(edc, 'easy') === 'e0 B3 B1 B3 e0 e0' && at(edc, 'position') === 'B5 B3 G5 B3 B5 B5' && at(edc, 'closed') === 'B5 B3 B1 B3 B5 B5' &&
      at(gScale, 'position') === 'A10 D7 D9 D10 G7 G9 G10 B8 B10 e7 e8',
      `E D C D E E: easiest ${at(edc, 'easy')}, one position ${at(edc, 'position')}, no open strings ${at(edc, 'closed')}; a G major scale in one position is the 7th-position shape`);
  }

  {
    // (v0.9.4) "Keep part" cuts a WAV straight from its bytes: exact samples, mono or stereo, any length
    const sr = 44100, x = new Float32Array(sr * 4); for (let i = 0; i < x.length; i++) x[i] = 0.4 * Math.sin(i / 7) * (i % 1000 < 500 ? 1 : -1);
    const w = SC.encodeWav(SC.floatToInt16(x), sr), a16 = new Int16Array(w, 44), s1 = SC.wavSlice(w, 1.25, 3.5), b16 = new Int16Array(s1.buf, 44);
    const st = new ArrayBuffer(44 + 8 * 1000), sv = new DataView(st), put = (o, t) => { for (let i = 0; i < 4; i++) sv.setUint8(o + i, t.charCodeAt(i)); };
    put(0, 'RIFF'); sv.setUint32(4, 36 + 8 * 1000, true); put(8, 'WAVE'); put(12, 'fmt '); sv.setUint32(16, 16, true); sv.setUint16(20, 1, true); sv.setUint16(22, 2, true);
    sv.setUint32(24, 8000, true); sv.setUint32(28, 32000, true); sv.setUint16(32, 4, true); sv.setUint16(34, 16, true); put(36, 'data'); sv.setUint32(40, 4000, true);
    for (let i = 0; i < 2000; i++) sv.setInt16(44 + i * 2, i, true);
    const s2 = SC.wavSlice(st, 0.03125, 0.0625), s2v = new Int16Array(s2.buf, 44);
    ok(SC.wavInfo(w).duration === 4 && s1.frames === Math.round(2.25 * sr) && b16.every((v, i) => v === a16[Math.round(1.25 * sr) + i]) && SC.wavInfo(s1.buf).duration === s1.frames / sr &&
      SC.wavInfo(st).channels === 2 && s2.frames === 250 && s2v[0] === 500 && s2v[499] === 999 && SC.wavSlice(w, 3.9, 9).frames === Math.round(0.1 * sr) &&
      SC.wavInfo(new Uint8Array(64).buffer) === null && SC.wavSlice(new Uint8Array([82, 73, 70, 70]).buffer, 0, 1) === null,
      'Keep part cuts a WAV from its own bytes: the same samples, mono and stereo, stopping at the end; other files are left to the decoder');
  }
  {
    // MIDI export can carry a General MIDI instrument (the app's playback sound choice); default stays 25
    const progAt = (m) => { const i = m.indexOf(0xc0); return i > 0 ? m[i + 1] : -1; };
    ok(progAt(SC.midiFile([{ start: 0, end: 0.5, midi: 60 }])) === 25 && progAt(SC.midiFile([{ start: 0, end: 0.5, midi: 60 }], 0, 73)) === 73 && progAt(SC.midiFile([{ start: 0, end: 0.5, midi: 60 }], 0, 0)) === 0 && progAt(SC.midiFile([{ start: 0, end: 0.5, midi: 60 }], 0, 999)) === 127,
      'MIDI export writes the chosen General MIDI program (default 25, clamped to 0–127)');
  }
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
