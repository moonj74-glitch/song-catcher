// Synthetic recordings for the tests: a source-filter voice model, sine whistles and a creaky
// ending. Nothing personal is read; every sample is generated here.
const SC = require('../song-catcher/detect.js');
const SR = 44100;
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
function rng(seed) { return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); }
// vowel formants [centre Hz, bandwidth Hz]
const VOWELS = { ah: [[730, 90], [1090, 110], [2440, 170]], oo: [[300, 60], [870, 80], [2240, 150]], ee: [[270, 60], [2290, 120], [3010, 200]] };
const resonance = (f, [F, B]) => 1 / Math.sqrt((1 - (f / F) ** 2) ** 2 + ((f * B) / (F * F)) ** 2);
/* A sung melody: glottal harmonics falling 1/h^1.5, shaped by vowel formants and a phone
   microphone's low cut (hp Hz), with vibrato and a little room noise. Whistles are pure sines. */
function sing(notes, { vowel = 'ah', hp = 200, dur = 0.42, gap = 0.07, vib = 0.35, noise = 0.004, whistle = false, seed = 11 } = {}) {
  const rnd = rng(seed);
  const x = new Float32Array(Math.ceil((notes.length * (dur + gap) + 0.3) * SR));
  let t0 = 0.15;
  for (const m of notes) {
    const f0 = hz(m);
    const amps = [];
    if (whistle) amps.push(1);
    else for (let h = 1; h * f0 < 5000; h++) { let g = 0; for (const fm of VOWELS[vowel]) g += resonance(h * f0, fm); const c = (h * f0 / hp) ** 2; amps.push((g * c / (1 + c)) / h ** 1.5); }
    const mx = Math.max(...amps);
    const n = Math.floor(dur * SR), s0 = Math.floor(t0 * SR);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR, f = f0 * 2 ** ((vib * Math.sin(2 * Math.PI * 5.5 * t)) / 12);
      ph += (2 * Math.PI * f) / SR;
      const env = Math.min(1, t / 0.03) * Math.min(1, (dur - t) / 0.05);
      let v = 0; for (let k = 0; k < amps.length; k++) v += (amps[k] / mx) * Math.sin((k + 1) * ph + k * 0.7);
      x[s0 + i] += 0.15 * env * v;
    }
    t0 += dur + gap;
  }
  for (let i = 0; i < x.length; i++) x[i] += noise * (rnd() * 2 - 1);
  return x;
}
/* Creaky voice ("vocal fry") trailing off after the last note: slow, slightly irregular pulses. */
function creakAfter(x, { f = 65, a = 0.12, dur = 0.5, seed = 5 } = {}) {
  const rnd = rng(seed), start = x.length / SR;
  const y = new Float32Array(x.length + Math.floor(0.6 * SR)); y.set(x);
  for (let t = start; t < start + dur; t += (1 / f) * (1 + 0.04 * (rnd() - 0.5))) {
    const i0 = Math.floor(t * SR);
    for (let j = 0; j < 300 && i0 + j < y.length; j++) y[i0 + j] += a * Math.exp(-j / 40) * Math.sin(j * 0.3);
  }
  return y;
}
const shape = [0, 2, 4, 5, 7, 9, 7, 5, 4, 2, 0, 7, 12, 7, 0];
const twinkle = [0, 0, 7, 7, 9, 9, 7, 5, 5, 4, 4, 2, 2, 0];
/* A 16-bit mono WAV file of samples x (for importing into the app, or as a fake microphone). */
const wav = (x) => Buffer.from(SC.encodeWav(SC.floatToInt16(x), SR));
module.exports = { SR, hz, rng, sing, creakAfter, shape, twinkle, wav };
