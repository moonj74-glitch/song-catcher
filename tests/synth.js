// Synthetic "sung" melodies for the tests: no personal recordings. A voice-like tone (harmonics,
// optional vibrato, slow pitch wander) per note, plus optional room sounds: mains hum (60 Hz, or
// 50 Hz with its 100 Hz harmonic), breath noise and "s" sounds. Deterministic (seeded).
const SR = 44100;
function make(melody, o = {}) { // melody: [[midi, seconds], ...]; null midi = a rest
  let seed = 1; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const tot = melody.reduce((s, [, d]) => s + d, 0) + 0.4, x = new Float32Array(Math.ceil(tot * SR));
  let t0 = 0.2, ph = 0, wander = 0;
  for (const [m, d] of melody) {
    const n0 = Math.floor(t0 * SR), n = Math.floor(d * SR), gain = (o.gain && o.gain(m, t0)) || 1;
    if (m != null) for (let i = 0; i < n; i++) {
      const t = i / SR, env = gain * Math.min(1, t / 0.04, (d - t) / 0.06);
      wander = (wander + (rnd() - 0.5) * 0.004) * 0.999;
      const vib = o.vibrato ? 0.3 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, t / 0.3) : 0;
      ph += (2 * Math.PI * 440 * Math.pow(2, (m - 69 + wander + vib) / 12)) / SR;
      let s = 0; for (let h = 1; h <= 8; h++) s += (o.harmonics ? o.harmonics[h - 1] || 0 : 1 / h) * Math.sin(h * ph);
      x[n0 + i] += 0.25 * env * s;
    }
    if (o.ess && m != null) { const b = Math.floor(0.08 * SR); for (let i = 0; i < b; i++) { const k = n0 + n - b + i; if (k < x.length) x[k] += o.ess * (rnd() * 2 - 1) * Math.sin((Math.PI * i) / b); } }
    t0 += d;
  }
  const hz = o.humHz || 60;
  for (let i = 0; i < x.length; i++) {
    if (o.hum) x[i] += o.hum * Math.sin((2 * Math.PI * hz * i) / SR);
    if (o.humHarmonic) x[i] += o.humHarmonic * Math.sin((2 * Math.PI * 2 * hz * i) / SR);
    if (o.breath) x[i] += o.breath * (rnd() * 2 - 1);
  }
  return x;
}
const tune = (ms, d = 0.42) => ms.map((m) => [m, d]);
const MELODIES = {
  low: tune([45, 45, 52, 52, 54, 54, 52, null, 50, 50, 49, 49, 47, 47, 45]), // a man's range: A2..F#3
  high: tune([67, 67, 74, 74, 76, 76, 74, null, 72, 72, 71, 71, 69, 69, 67]), // a woman's range: G4..E5
  wide: tune([55, 59, 62, 67, 71, 74, 79, 74, 71, 67, 62, 59, 55], 0.4), // two octaves, G3..G5
};
module.exports = { SR, make, tune, MELODIES };
