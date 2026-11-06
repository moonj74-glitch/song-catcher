// Song Catcher 0.5.0: how real singers move the pitch without starting a new note (wide vibrato,
// scoops, slides, fall-offs), quick notes, and high whistles. Version 0.4.0 fails many of these.
const SC = require('../song-catcher/detect.js');
const { voice } = require('./synth.js');
const SR = 44100;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const names = (r) => r.notes.map((n) => SC.midiName(n.midi)).join(' ');
const N = (arr) => arr.map((n) => SC.midiName(Array.isArray(n) ? n[0] : n)).join(' ');

// One continuous sound following a pitch contour (semitones), with optional loudness contour and vibrato.
function contour(dur, midiAt, ampAt, vib, vibRate) {
  const n = Math.round(dur * SR), x = new Float32Array(n + Math.round(0.3 * SR));
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const m = midiAt(t) + (vib ? vib * Math.sin(2 * Math.PI * (vibRate || 5.5) * t) : 0);
    ph += 2 * Math.PI * 440 * Math.pow(2, (m - 69) / 12) / SR;
    const env = Math.min(1, t / 0.03, (dur - t) / 0.03) * (ampAt ? ampAt(t) : 1);
    x[i] = 0.25 * env * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph) + 0.15 * Math.sin(4 * ph));
  }
  return x;
}
// A phrase in one breath: notes [midi, seconds]; each may be scooped into from below, glided into
// from the previous note, and re-attacked (a short dip in loudness) or sung legato.
function phrase(notes, { scoop = 0, sd = 0.12, glide = 0, vib = 0, dips = true } = {}) {
  const starts = []; let T = 0; for (const [, d] of notes) { starts.push(T); T += d; }
  const midiAt = (t) => {
    let i = starts.length - 1; while (i > 0 && t < starts[i]) i--;
    const m = notes[i][0], u = t - starts[i];
    if (scoop && u < sd) return m - scoop * (1 - u / sd);
    if (glide && i > 0 && u < glide) { const p = notes[i - 1][0]; return p + (m - p) * (u / glide); }
    return m;
  };
  const ampAt = dips ? (t) => { let a = 1; for (const s of starts.slice(1)) a *= 1 - 0.9 * Math.exp(-(((t - s) / 0.025) ** 2)); return a; } : null;
  return contour(T, midiAt, ampAt, vib);
}
const s = (midi, dur, o = {}) => Object.assign({ midi, dur, gap: 0.08 }, o);
let seed = 2026; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
function randomTune(len, durLo, durHi) {
  let m = 55 + Math.floor(rnd() * 12); const out = [];
  for (let i = 0; i < len; i++) {
    out.push([m, durLo + (durHi - durLo) * rnd()]);
    let step = 0; while (step === 0) step = Math.round(rnd() * 10 - 5);
    m = Math.max(50, Math.min(74, m + step));
    if (m === out[out.length - 1][0]) m += step > 0 ? -2 : 2; // never the same note twice in a row
  }
  return out;
}

(async () => {
  const tune = [60, 62, 64, 65, 67, 65, 64, 62, 60].map((m) => [m, 0.45]);
  const want = N(tune);
  let r;

  // Vibrato: the pitch swings around the note, often half a semitone or more each way.
  r = await SC.analyze(voice(tune.map(([m]) => s(m, 0.8, { vib: 0.7 }))), SR, {});
  ok(names(r) === want, `Held notes with wide vibrato (70 cents each way) stay one note each (${names(r)})`);
  ok(Math.abs(r.tuningCents) < 15, `...and do not throw off the tuning (${r.tuningCents} cents)`);
  r = await SC.analyze(voice(tune.map(([m]) => s(m, 0.8, { vib: 1.0 }))), SR, {});
  ok(names(r) === want, `Even a full semitone of vibrato each way (${names(r)})`);
  r = await SC.analyze(phrase(tune, { glide: 0.06, dips: false, vib: 0.7 }), SR, {});
  ok(names(r) === want, `Legato singing with wide vibrato, no breaks between notes (${names(r)})`);

  // Scoops: sliding up into a note from below.
  r = await SC.analyze(phrase(tune, { scoop: 1, sd: 0.12 }), SR, {});
  ok(names(r) === want, `Scooping a semitone up into each note adds no extra notes (${names(r)})`);
  r = await SC.analyze(phrase(tune, { scoop: 2, sd: 0.15 }), SR, {});
  ok(names(r) === want, `Scooping a whole step up into each note (${names(r)})`);
  r = await SC.analyze(phrase(tune, { scoop: 1, sd: 0.12, vib: 0.5 }), SR, {});
  ok(names(r) === want, `Scoops with vibrato (${names(r)})`);
  r = await SC.analyze(voice(tune.flatMap(([m]) => [s(m - 1, 0.12, { gap: 0, slideTo: m, slideDur: 0.12 }), s(m, 0.4)])), SR, {});
  ok(names(r) === want, `A scoop followed by a fresh attack on the note belongs to that note (${names(r)})`);

  // Slides and fall-offs.
  r = await SC.analyze(contour(1.0, (t) => (t < 0.2 ? 55 : t < 0.5 ? 55 + 2 * (t - 0.2) / 0.3 : 57)), SR, {});
  ok(names(r) === 'G3 A3', `A blues slide from G up to A gives G and A, no passing G# (${names(r)})`);
  r = await SC.analyze(voice([s(55, 0.5, { gap: 0, slideTo: 57, slideDur: 0.3 }), s(57, 0.5)]), SR, {});
  ok(names(r) === 'G3 A3', `A slide followed by a fresh attack (${names(r)})`);
  r = await SC.analyze(contour(0.8, (t) => (t < 0.6 ? 64 : 64 - 3 * (t - 0.6) / 0.2)), SR, {});
  ok(names(r) === 'E4', `Falling off the end of a note adds no extra notes (${names(r)})`);
  r = await SC.analyze(phrase(tune, { glide: 0.15, dips: false }), SR, {});
  ok(names(r) === want, `Slow legato slides between every note (${names(r)})`);

  // Quick notes must still be found.
  const run = [60, 62, 64, 65, 67, 69, 71, 72].map((m) => [m, 0.2]);
  r = await SC.analyze(phrase(run, { glide: 0.04, dips: false }), SR, {});
  ok(names(r) === N(run), `A quick legato run of 200 ms notes (${names(r)})`);
  const quick = [60, 62, 64, 62, 60, 62, 64].map((m) => [m, 0.15]);
  r = await SC.analyze(phrase(quick, { dips: true }), SR, {});
  ok(names(r) === N(quick), `Quick re-attacked 150 ms notes (${names(r)})`);
  r = await SC.analyze(phrase([[60, 0.4], [62, 0.12], [60, 0.4]], { dips: false, glide: 0.02 }), SR, {});
  ok(names(r) === 'C4 D4 C4', `A 120 ms ornament sung legato is kept (${names(r)})`);
  r = await SC.analyze(phrase([[60, 0.4], [61, 0.13], [62, 0.4]], { dips: false, glide: 0.03 }), SR, {});
  ok(names(r) === 'C4 C#4 D4', `A quick half step sung legato is kept (${names(r)})`);

  // High whistling (used to be read an octave low above E7).
  const wh = [84, 88, 91, 96, 98, 100, 101, 103];
  r = await SC.analyze(voice(wh.map((m) => s(m, 0.35)), { harm: [1] }), SR, {});
  ok(names(r) === N(wh), `High whistling up to G7 (${names(r)})`);

  // Random melodies (fixed, so the result is repeatable): how many come out exactly right.
  const score = async (count, mk) => {
    let exact = 0;
    for (let i = 0; i < count; i++) { const [tn, x] = mk(); if (names(await SC.analyze(x, SR, {})) === N(tn)) exact++; }
    return exact;
  };
  let e = await score(20, () => { const tn = randomTune(7, 0.25, 0.6); return [tn, phrase(tn, { dips: true })]; });
  ok(e === 20, `Random plain melodies: ${e} of 20 exactly right`);
  e = await score(20, () => { const tn = randomTune(7, 0.3, 0.7); return [tn, phrase(tn, { dips: true, scoop: 0.5 + 1.5 * rnd(), sd: 0.06 + 0.09 * rnd() })]; });
  ok(e >= 18, `Random melodies with scoops: ${e} of 20 exactly right (at least 18)`);
  e = await score(20, () => { const tn = randomTune(7, 0.35, 0.8); return [tn, phrase(tn, { dips: rnd() < 0.5, glide: 0.05, vib: 0.5 + 0.3 * rnd() })]; });
  ok(e >= 15, `Random melodies with wide vibrato (50-80 cents): ${e} of 20 exactly right (at least 15)`);
  e = await score(20, () => { const tn = randomTune(8, 0.13, 0.2); return [tn, phrase(tn, { dips: rnd() < 0.5, glide: 0.03 })]; });
  ok(e >= 18, `Random quick melodies (130-200 ms notes): ${e} of 20 exactly right (at least 18)`);

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
