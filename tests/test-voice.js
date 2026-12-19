// Song Catcher 0.4.0: detection cases that real voices produce — slow pitch drift and brief octave mistakes.
const SC = require('../song-catcher/detect.js');
const { voice, SR } = require('./synth.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const names = (r) => r.notes.map((n) => SC.midiName(n.midi)).join(' ');
const s = (midi, dur, o = {}) => Object.assign({ midi, dur, gap: 0.08 }, o);
const midiEvents = (mf) => {
  const out = []; let pos = 22, tick = 0;
  while (pos < mf.length) {
    let d = 0, b; do { b = mf[pos++]; d = (d << 7) | (b & 0x7f); } while (b & 0x80);
    tick += d; const st = mf[pos++];
    if (st === 0xff) { pos++; const len = mf[pos++]; pos += len; continue; }
    if ((st & 0xf0) === 0xc0) { pos++; continue; }
    out.push([tick, st & 0xf0]); pos += 2;
  }
  return out;
};

(async () => {
  const tune = [60, 62, 64, 65, 67, 65, 64, 62, 60, 62, 64, 64, 62, 62, 60, 60]; // 16 notes, about 8 s
  const want = tune.map(SC.midiName).join(' ');

  // 1. A singer who slowly goes flat by 1.4 semitones over the phrase (a long unaccompanied hum)
  let r = await SC.analyze(voice(tune.map((m, i) => s(m, 0.42, { cents: -140 * i / (tune.length - 1), vib: 0.15 }))), SR, {});
  ok(names(r) === want, `Drifting 140 cents flat over the phrase: every note still right (${names(r)})`);
  ok(r.driftCents >= 70, `Drift is measured and reported (${r.driftCents} cents measured; true drift 140)`);

  // 2. Drifting sharp, more gently
  r = await SC.analyze(voice(tune.map((m, i) => s(m, 0.42, { cents: 70 * i / (tune.length - 1) }))), SR, {});
  ok(names(r) === want, `Drifting 70 cents sharp: every note still right`);

  // 3. A steady singer 45 cents flat (the old median could split across the +/-50 cent boundary)
  r = await SC.analyze(voice(tune.slice(0, 8).map((m, i) => s(m, 0.4, { cents: i % 2 ? -46 : -44 }))), SR, {});
  ok(names(r) === tune.slice(0, 8).map(SC.midiName).join(' '), `Steady 45 cents flat: every note right, tuning ${r.tuningCents} cents`);

  // 4. A steady, in-tune singer is unchanged
  r = await SC.analyze(voice(tune.map((m) => s(m, 0.4))), SR, {});
  ok(names(r) === want && Math.abs(r.tuningCents) < 5 && r.driftCents < 10, `In tune: unchanged (tuning ${r.tuningCents}, drift ${r.driftCents})`);

  // 5. One deliberately bent (blue) note 40 cents flat does not pull its neighbours
  r = await SC.analyze(voice([s(64, .4), s(67, .4), s(69, .4, { cents: -40 }), s(67, .4), s(64, .5)]), SR, {});
  ok(names(r) === 'E4 G4 A4 G4 E4', `A single bent note keeps its neighbours right (${names(r)})`);

  // Continuous sound with a pitch contour and loudness contour (no fades between pieces),
  // which is how a real misread octave happens: inside one unbroken sound.
  const contour = (dur, midiAt, ampAt) => {
    const n = Math.round(dur * SR), x = new Float32Array(n + Math.round(0.3 * SR));
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR, f = 440 * Math.pow(2, (midiAt(t) - 69) / 12);
      ph += 2 * Math.PI * f / SR;
      const env = Math.min(1, t / 0.03, (dur - t) / 0.03) * (ampAt ? ampAt(t) : 1);
      x[i] = 0.25 * env * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph) + 0.15 * Math.sin(4 * ph));
    }
    return x;
  };
  const dip = (c) => (t) => 1 - 0.9 * Math.exp(-(((t - c) / 0.025) ** 2));

  // 6. Brief octave mistake inside a held note (120 ms read an octave high)
  r = await SC.analyze(contour(1.2, (t) => (t > 0.5 && t < 0.62 ? 69 : 57)), SR, {});
  ok(names(r) === 'A3', `Octave mistake inside a held note is folded back: one A3 (${names(r)})`);

  // 7. Octave mistake at the start of a note (breathy attack read an octave low)
  r = await SC.analyze(contour(0.7, (t) => (t < 0.1 ? 52 : 64)), SR, {});
  ok(names(r) === 'E4', `Octave mistake at the start of a note is folded in (${names(r)})`);

  // 8. Octave mistake at the end of a note
  r = await SC.analyze(contour(0.7, (t) => (t > 0.6 ? 74 : 62)), SR, {});
  ok(names(r) === 'D4', `Octave mistake at the end of a note is folded in (${names(r)})`);

  // 9. A real, sung octave leap (legato, no break) is kept
  r = await SC.analyze(contour(1.2, (t) => (t > 0.4 && t < 0.8 ? 69 : 57)), SR, {});
  ok(names(r) === 'A3 A4 A3', `A real octave leap is kept (${names(r)})`);

  // 10. Repeated notes ("da da") where the second attack is misread an octave high
  r = await SC.analyze(contour(1.0, (t) => (t > 0.5 && t < 0.6 ? 76 : 64), dip(0.5)), SR, {});
  ok(names(r) === 'E4 E4', `Repeated notes stay separate when an attack is misread (${names(r)})`);

  // 10b. Repeated notes without any misreading stay separate too
  r = await SC.analyze(contour(1.0, () => 64, dip(0.5)), SR, {});
  ok(names(r) === 'E4 E4', `Repeated notes with a re-attack stay separate (${names(r)})`);

  // 10c. (Polish, Nov 15) The same note sung again after a short silent break ("da da da"; 20 ms of silence, shorter
  // than one 46 ms analysis frame, whose loudness hardly dips across it) stays separate at 44.1 and 22.05 kHz.
  // Paired: a held note whose loudness only half-dips for 10 ms, and slow tremolo, stay one note; low notes (below F2,
  // whose loudness over a short window rises and falls with their own waveform) are left as before.
  { const reps = (midi, count, dur, sr, o = {}) => { const tot = count * dur, x = new Float32Array(Math.round((tot + 0.4) * sr)), f = 440 * 2 ** ((midi - 69) / 12); let ph = 0;
      for (let i = 0; i < x.length; i++) { const t = i / sr - 0.2; if (t < 0 || t > tot) continue; const u = t - Math.floor(t / dur) * dur;
        let env = Math.min(1, t / 0.02, (tot - t) / 0.02);
        if (o.gap) env = u > dur - o.gap ? 0 : env * Math.min(1, u / 0.008, (dur - o.gap - u) / 0.008);
        if (o.half) for (let j = 1; j < count; j++) { const z = (t - j * dur) / 0.01; env *= 1 - 0.5 * Math.exp(-z * z); }
        if (o.trem) env *= 1 - o.trem * (0.5 + 0.5 * Math.sin(2 * Math.PI * 5 * t));
        ph += 2 * Math.PI * f / sr; x[i] = 0.25 * env * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph)); }
      return x; };
    const counts = [];
    for (const sr of [44100, 22050]) for (const [midi, dur] of [[64, 0.5], [64, 0.2], [69, 0.15], [57, 0.3]]) counts.push((await SC.analyze(reps(midi, 6, dur, sr, { gap: 0.02 }), sr, {})).notes.length);
    ok(counts.every((c) => c === 6), `The same note sung six times with 20 ms silent breaks gives six notes (E4 at 500 and 200 ms, A4 at 150 ms, A3 at 300 ms, at 44.1 and 22.05 kHz: ${counts.join(' ')}; it was one long note)`);
    const one = [];
    for (const o of [{ half: true }, { trem: 0.4 }]) one.push(names(await SC.analyze(reps(64, 3, 0.4, 44100, o), 44100, {})));
    ok(one.every((n) => n === 'E4'), `A held E4 whose loudness half-dips for 10 ms, or with slow tremolo, stays one note (${one.join(' / ')})`); }

  // 11. Octave jumps across a rest are never folded
  r = await SC.analyze(voice([s(60, .4, { gap: .2 }), s(72, .15, { gap: .2 }), s(60, .4)]), SR, {});
  ok(names(r) === 'C4 C5 C4', `A short note an octave away after a rest is kept (${names(r)})`);

  // 12. A deliberate key change (the phrase repeated a semitone, then a whole step, higher) is
  // musical movement, not drift: every note is read in the new key
  const phrase = [60, 64, 67, 64, 62, 60];
  const keys = [0, 1, 2].flatMap((k) => phrase.map((m) => m + k));
  r = await SC.analyze(voice(keys.map((m) => s(m, 0.4))), SR, {});
  ok(names(r) === keys.map(SC.midiName).join(' ') && r.driftCents < 25, `A deliberate key change up a semitone and a whole step is kept, not treated as drift (${names(r)})`);

  // 13. A microphone with a constant offset (DC) does not join repeated notes
  let allThree = true;
  for (const dc of [0.01, 0.02, 0.05, 0.1]) {
    const x = voice([{ midi: 64, dur: 1.2, gap: 0, dip: [0.4, 0.8] }]).map((v) => v + dc);
    allThree = allThree && names(await SC.analyze(x, SR, {})) === 'E4 E4 E4';
  }
  ok(allThree, 'A note sung three times stays three notes even with a constant offset from the microphone (0.01 to 0.1)');

  // 14. One damaged sample (not a number) does not wipe out the recording
  const n = 44100 * 2.5, z = new Float32Array(n), sc5 = [60, 62, 64, 65, 67];
  for (let i = 0; i < n; i++) { const k = Math.min(4, Math.floor(i / (n / 5))), u = i % (n / 5); z[i] = 0.3 * Math.sin(2 * Math.PI * 440 * Math.pow(2, (sc5[k] - 69) / 12) * i / 44100) * (u < 800 ? u / 800 : 1); }
  z[1000] = NaN; z[50000] = Infinity;
  r = await SC.analyze(z, 44100, {});
  ok(names(r) === 'C4 D4 E4 F4 G4', `A file with damaged samples still gives its notes (${names(r)})`);

  // 15. MIDI: the same pitch again before the first has ended
  const mf = SC.midiFile([{ start: 0, end: 0.501, midi: 60 }, { start: 0.5, end: 1, midi: 60 }]);
  const evs = []; let pos = 22, tick = 0; // after the file and track headers: read every event
  while (pos < mf.length) {
    let d = 0, b; do { b = mf[pos++]; d = (d << 7) | (b & 0x7f); } while (b & 0x80);
    tick += d; const st = mf[pos++];
    if (st === 0xff) { pos++; const len = mf[pos++]; pos += len; continue; } // name, tempo, end of track
    if ((st & 0xf0) === 0xc0) { pos++; continue; } // instrument
    evs.push([tick, st & 0xf0]); pos += 2;
  }
  ok(JSON.stringify(evs) === JSON.stringify([[0, 0x90], [480, 0x80], [480, 0x90], [960, 0x80]]), 'MIDI: a note ends before the same pitch starts again, so neither is cut short (' + JSON.stringify(evs) + ')');
  const overlapEvents = midiEvents(SC.midiFile([{ start: 0, end: 10, midi: 60 }, { start: 5, end: 6, midi: 60 }, { start: 7, end: 8, midi: 60 }]));
  ok(JSON.stringify(overlapEvents) === JSON.stringify([[0, 0x90], [4800, 0x80], [4800, 0x90], [6720, 0x80], [6720, 0x90], [9600, 0x80]]),
    'MIDI: a three-note same-pitch overlap chain articulates every start without a silent gap (' + JSON.stringify(overlapEvents) + ')');
  const duplicateEvents = midiEvents(SC.midiFile([{ start: 0, end: 10, midi: 60 }, { start: 0, end: 5, midi: 60 }]));
  ok(JSON.stringify(duplicateEvents) === JSON.stringify([[0, 0x90], [9600, 0x80]]),
    'MIDI: exact duplicate pitch/start rows collapse to one note-on and retain the full overlap chain (' + JSON.stringify(duplicateEvents) + ')');
  const subTickEvents = midiEvents(SC.midiFile([{ start: 0, end: 0.0001, midi: 60 }, { start: 0.0004, end: 0.01, midi: 60 }]));
  ok(JSON.stringify(subTickEvents) === JSON.stringify([[0, 0x90], [0, 0x90], [1, 0x80], [10, 0x80]]),
    'MIDI: distinct sub-tick coverage chains keep both note-ons while exact duplicates still collapse (' + JSON.stringify(subTickEvents) + ')');

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
