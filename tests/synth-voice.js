// Controlled synthetic singing for detection tests: a harmonic source with spectral tilt, vowel
// formants and vibrato. Deterministic. No personal recordings are used anywhere in the tests.
const SR = 44100;
function makeRng(seed) { let s = seed; return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff; }
function sing(notes, { formants = [700, 1220, 2600], tilt = 1.2, vibrato = 0.3, noise = 0.01, glide = 0, h2 = 1, seed = 7 } = {}) {
  const rnd = makeRng(seed);
  const total = notes.reduce((t, n) => t + n.d + 0.08, 0.3);
  const x = new Float32Array(Math.ceil(total * SR));
  let pos = Math.floor(0.15 * SR), phase = 0;
  for (const n of notes) {
    const len = Math.floor(n.d * SR);
    const f0 = 440 * 2 ** ((n.midi - 69) / 12);
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const g = glide && t < 0.06 ? 2 ** ((-glide * (1 - t / 0.06)) / 12) : 1;
      const f = f0 * g * 2 ** ((vibrato * Math.sin(2 * Math.PI * 5.5 * t)) / 12);
      phase += (2 * Math.PI * f) / SR;
      let v = 0;
      for (let k = 1; f * k < 5000; k++) {
        const fk = f * k;
        let amp = 1 / k ** tilt;
        if (k === 2) amp *= h2;
        let env = 0.05;
        for (const F of formants) env += Math.exp(-(((fk - F) / 120) ** 2));
        v += amp * env * Math.sin(k * phase);
      }
      const a = Math.min(1, i / (0.02 * SR), (len - i) / (0.03 * SR));
      x[pos + i] = 0.3 * a * v + noise * (rnd() * 2 - 1);
    }
    pos += len + Math.floor(0.08 * SR);
  }
  return x;
}
const melody = (base, steps, d = 0.4) => steps.map((s) => ({ midi: base + s, d }));
const BDAY = [0, 0, 2, 0, 5, 4, 0, 0, 2, 0, 7, 5, 0, 0, 12, 9, 5, 4, 2, 10, 10, 9, 5, 7, 5];
const VOICES = {
  bass: { range: [38, 50], formants: [500, 900, 2300] },
  baritone: { range: [43, 55], formants: [600, 1040, 2250] },
  tenor: { range: [48, 60], formants: [650, 1100, 2400] },
  alto: { range: [55, 65], formants: [800, 1150, 2800] },
  soprano: { range: [60, 72], formants: [850, 1600, 2900] },
  'soprano, "ee" vowel': { range: [60, 72], formants: [300, 2300, 3000], h2: 3 },
  child: { range: [65, 74], formants: [900, 1800, 3200] },
  whistle: { range: [80, 88], formants: [2000], tilt: 3, vibrato: 0.1 },
};
// 16-bit mono WAV bytes, for browser import tests.
function wav(x) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2);
  return b;
}
module.exports = { SR, sing, melody, BDAY, VOICES, wav };
