// Song Catcher 0.4.0: detection cases that real voices produce — slow pitch drift and brief octave mistakes.
const SC = require('../song-catcher/detect.js');
const { voice, SR } = require('./synth.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const names = (r) => r.notes.map((n) => SC.midiName(n.midi)).join(' ');
const s = (midi, dur, o = {}) => Object.assign({ midi, dur, gap: 0.08 }, o);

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

  // 11. Octave jumps across a rest are never folded
  r = await SC.analyze(voice([s(60, .4, { gap: .2 }), s(72, .15, { gap: .2 }), s(60, .4)]), SR, {});
  ok(names(r) === 'C4 C5 C4', `A short note an octave away after a rest is kept (${names(r)})`);

  // 12. Electrical hum (60 Hz) in the silences before, between and after notes is never taken for a note
  r = await SC.analyze(voice([s(62, .4), s(66, .4), s(69, .5)], { lead: 0.5, hum: 0.025 }), SR, {});
  ok(names(r) === 'D4 F#4 A4', `Mains hum adds no phantom notes (${names(r)})`);

  // 13. High whistling, up to G7 (about 3.1 kHz)
  r = await SC.analyze(voice([s(100, .3), s(98, .3), s(100, .3), s(103, .4)], { harm: [1] }), SR, {});
  ok(names(r) === 'E7 D7 E7 G7', `A high whistle is heard (${names(r)})`);

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
