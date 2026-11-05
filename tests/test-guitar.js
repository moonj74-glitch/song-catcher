// Pure Node checks for melody detection and guitar fingering, on synthetic recordings with known notes.
// Covers the "?" in the tab: why real recordings produced notes the guitar could not place, and the fix.
const assert = require('assert');
const SC = require('../song-catcher/detect.js');
let count = 0;
const check = (name, fn) => { fn(); count++; console.log('PASS  ' + name); };
const asyncCheck = async (name, fn) => { await fn(); count++; console.log('PASS  ' + name); };

/* ---------- synthetic sound ---------- */
const SR = 44100;
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
// a voice-like note: harmonics with a natural fall-off, vibrato, soft start and end
function tone(midi, dur) {
  const f = 440 * Math.pow(2, (midi - 69) / 12), n = Math.round(dur * SR), x = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, env = Math.min(1, t / 0.03, (dur - t) / 0.04), vib = 0.35 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, t / 0.25);
    ph += 2 * Math.PI * f * Math.pow(2, vib / 12) / SR;
    let v = 0;
    for (let h = 1; h <= 18; h++) { if (f * h > SR / 2.2) break; v += Math.pow(10, -6 * Math.log2(h) / 20) * Math.sin(h * ph); }
    x[i] = v * 0.12 * env;
  }
  return x;
}
const silence = (d) => new Float32Array(Math.round(d * SR));
function cat(parts) { const n = parts.reduce((a, p) => a + p.length, 0), x = new Float32Array(n); let o = 0; for (const p of parts) { x.set(p, o); o += p.length; } return x; }
const sing = (mel) => cat(mel.flatMap(([m, d]) => [tone(m, d), silence(0.06)]));
// sounds a phone picks up that are not singing
const bump = () => { const n = Math.round(0.25 * SR), x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = 0.25 * Math.sin(2 * Math.PI * 62 * i / SR) * Math.exp(-i / SR / 0.12); return x; };
const squeak = () => { const d = 0.18, n = Math.round(d * SR), x = new Float32Array(n); for (let i = 0; i < n; i++) { const t = i / SR; x[i] = 0.08 * Math.sin(2 * Math.PI * 2900 * (1 + 0.02 * t) * t) * Math.min(1, t / 0.01, (d - t) / 0.02); } return x; };
const talk = () => cat([45, 48, 44, 42].flatMap((m) => [tone(m, 0.14), silence(0.06)]));
const TWINKLE_HIGH = [[72, .45], [72, .45], [79, .45], [79, .45], [81, .45], [81, .45], [79, .8], [77, .45], [77, .45], [76, .45], [76, .45], [74, .45], [74, .45], [72, .8]];
const MELODIES = {
  'a high voice': TWINKLE_HIGH,
  'a low voice': TWINKLE_HIGH.map(([m, d]) => [m - 24, d]),
  'a bass voice down to E2': [[40, .5], [43, .5], [45, .5], [47, .5], [45, .5], [43, .5], [40, .9]],
  'an octave leap': [[60, .6], [72, .6], [71, .3], [67, .3], [69, .3], [71, .3], [72, .7]],
};
const tabOf = (notes) => { const k = SC.autoOctaveShift(notes); return { k, frets: SC.fingerTab(notes.map((n) => n.midi + 12 * k)) }; };
const sounds = (p) => SC.STANDARD_TUNING[p.s] + p.f;

/* the automatic octave choice as it was before weights and stray notes (0.6.5), to prove nothing changed for plain lists */
function oldChoose(midis) {
  if (!midis.length) return 0;
  let best = 0, bestScore = -Infinity;
  for (const k of [0, 1, -1, 2, -2]) {
    let inRange = 0, fretSum = 0;
    for (const m of midis) { const ps = SC.positions(m + 12 * k, SC.STANDARD_TUNING, SC.MAX_FRET); if (ps.length) { inRange++; fretSum += Math.min.apply(null, ps.map((p) => p.f)); } }
    const score = inRange * 10 - (inRange ? (fretSum / inRange) * 0.3 : 0) - Math.abs(k);
    if (score > bestScore) { bestScore = score; best = k; }
  }
  return best;
}

(async () => {
  /* ---------- fingering ---------- */
  check('Every note the guitar can reach keeps exactly the fingering it had before', () => {
    const r = rng(11);
    for (let t = 0; t < 200; t++) {
      const ms = Array.from({ length: 2 + Math.floor(r() * 20) }, () => 40 + Math.floor(r() * 40)); // E2..G5: all reachable
      assert.deepStrictEqual(SC.fingerTab(ms), SC.fingerTabExact(ms));
    }
  });
  check('A note out of reach gets a real fret an octave away, marked, instead of no fingering', () => {
    const ms = [72, 74, 84, 76, 35, 31, 100];
    const ex = SC.fingerTabExact(ms), fr = SC.fingerTab(ms);
    ms.forEach((m, i) => {
      if (ex[i]) { assert.deepStrictEqual(fr[i], ex[i]); return; }
      assert.ok(fr[i], 'a fret for ' + SC.midiName(m));
      assert.ok(fr[i].fold, 'marked as moved');
      assert.strictEqual(sounds(fr[i]), m + 12 * fr[i].fold, 'the fret plays the same note, octaves away');
      assert.ok(fr[i].f >= 0 && fr[i].f <= SC.MAX_FRET);
    });
    assert.deepStrictEqual(ms.map((m, i) => fr[i].fold || 0), [0, 0, -1, 0, 1, 1, -2]);
  });
  check('The text tab shows moved notes in brackets and says why', () => {
    const notes = [72, 84, 74].map((m) => ({ midi: m })), fr = SC.fingerTab(notes.map((n) => n.midi));
    const txt = SC.textTab(notes, fr, 0);
    assert.ok(!/\?/.test(txt.split('\n').slice(-7).join('\n')), 'no ? on the strings');
    assert.match(txt, /\(\d+\)/);
    assert.match(txt, /Frets in brackets: a note the guitar cannot reach at this setting, played an octave lower instead/);
  });

  /* ---------- the automatic octave ---------- */
  check('Without lengths, the automatic octave choice is the same as before for any melody', () => {
    const r = rng(5);
    for (let t = 0; t < 300; t++) {
      const ms = Array.from({ length: 1 + Math.floor(r() * 25) }, () => 28 + Math.floor(r() * 70));
      assert.strictEqual(SC.chooseOctaveShift(ms), oldChoose(ms));
    }
  });
  check('Stray notes: short and over an octave outside the middle of the melody, never hand-corrected ones', () => {
    const mel = TWINKLE_HIGH.map(([m, d], i) => ({ midi: m, start: i, end: i + d }));
    const withStray = [{ midi: 35, start: -1, end: -0.75 }, ...mel, { midi: 102, start: 20, end: 20.2 }];
    assert.deepStrictEqual(SC.strayNotes(withStray), [0, withStray.length - 1]);
    assert.deepStrictEqual(SC.strayNotes(mel), [], 'a plain melody has none');
    assert.deepStrictEqual(SC.strayNotes([{ ...withStray[0], edited: true }, ...withStray.slice(1)]), [withStray.length - 1], 'a corrected note is never stray');
    assert.deepStrictEqual(SC.strayNotes([{ midi: 35, start: -2, end: -1 }, ...mel]), [], 'a long note is never stray');
    assert.deepStrictEqual(SC.strayNotes(mel.slice(0, 3)), [], 'too few notes to judge');
  });
  check('The octave leap in a melody is not stray', () => {
    const notes = MELODIES['an octave leap'].map(([m, d], i) => ({ midi: m, start: i, end: i + d }));
    assert.deepStrictEqual(SC.strayNotes(notes), []);
  });

  /* ---------- whole recordings ---------- */
  for (const [name, mel] of Object.entries(MELODIES)) {
    await asyncCheck(`Singing with ${name}: every note found, and every note placed exactly on the guitar`, async () => {
      const r = await SC.analyze(sing(mel), SR, { sensitivity: 0.5 });
      assert.deepStrictEqual(r.notes.map((n) => n.midi), mel.map((n) => n[0]));
      const { frets } = tabOf(r.notes);
      assert.ok(frets.every((p) => p && !p.fold), 'no brackets, no ?');
    });
  }
  // The reported problem. One octave setting covers the whole melody, and the guitar reaches 39
  // semitones (E2 to G5). Sounds that are not singing (talking before the song, a bump of the
  // phone, a squeak) come out as notes far outside the melody, so before 0.6.6 some notes had no
  // fret and showed "?", and the automatic setting could even be pulled away from the melody so
  // that real sung notes showed "?" (talking before a high melody left its A5s without frets).
  const CASES = [
    ['a bump of the phone before the song', () => cat([bump(), silence(0.2), sing(TWINKLE_HIGH)]), ['B1']],
    ['talking before the song', () => cat([talk(), silence(0.3), sing(TWINKLE_HIGH)]), ['A2', 'C3', 'G#2', 'F#2']],
    ['talking, the song, then a squeak', () => cat([talk(), silence(0.3), sing(TWINKLE_HIGH), silence(0.2), squeak()]), ['A2', 'C3', 'G#2', 'F#2', 'F#7']],
  ];
  for (const [name, make, strays] of CASES) {
    await asyncCheck(`A recording with ${name}: the melody is placed exactly at the melody's octave; the other sounds are named and get bracketed frets, no ?`, async () => {
      const r = await SC.analyze(make(), SR, { sensitivity: 0.5 });
      const notes = r.notes, idx = SC.strayNotes(notes);
      assert.deepStrictEqual(idx.map((i) => SC.midiName(notes[i].midi)), strays);
      const { k, frets } = tabOf(notes);
      assert.strictEqual(k, -1, 'one octave lower, as for the melody alone');
      notes.forEach((n, i) => {
        assert.ok(frets[i], 'a fret for every note');
        if (idx.includes(i)) assert.ok(frets[i].fold, 'stray sound: bracketed');
        else { assert.ok(!frets[i].fold, 'sung note: exact'); assert.strictEqual(sounds(frets[i]), n.midi - 12); }
      });
      const sung = notes.filter((n, i) => !idx.includes(i)).map((n) => n.midi);
      assert.deepStrictEqual(sung, TWINKLE_HIGH.map((n) => n[0]), 'the sung notes are found exactly');
    });
  }
  console.log(`\n${count} guitar checks passed`);
})().catch((e) => { console.error('FAIL ', e && e.stack || e); process.exit(1); });
