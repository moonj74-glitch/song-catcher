// Synthetic test voices with known notes (no personal recordings are used anywhere in the tests).
// A "voice" is a set of harmonics with optional vibrato, slight pitch jitter, breath noise and
// a steady background tone (for example 60 Hz electrical hum) that keeps sounding in the pauses.
'use strict';
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const VOICE = [1, 0.6, 0.4, 0.25, 0.15, 0.1];
const WEAK_FUNDAMENTAL = [0.25, 1, 0.3, 0.6, 0.2, 0.3];

function render(melody, opts = {}) {
  const { sr = 44100, harm = [1], vib = 0, noise = 0, gap = 0.06, dur = 0.45, seed = 1, hum = 0, humHz = 60, level = 0.3, levels = null, lead = 0 } = opts;
  const r = rng(seed);
  const out = [];
  let phase = 0;
  const bg = () => noise * (r() - 0.5) + hum * Math.sin(2 * Math.PI * humHz * (out.length / sr));
  for (let i = 0; i < lead * sr; i++) out.push(bg());
  melody.forEach((midi, idx) => {
    const f0 = 440 * 2 ** ((midi - 69) / 12);
    const n = Math.round(dur * sr);
    const amp = levels ? levels[idx] : level;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const env = Math.min(1, t / 0.03) * Math.min(1, (dur - t) / 0.05);
      const f = f0 * (1 + vib * Math.sin(2 * Math.PI * 5.5 * t)) * (1 + 0.002 * (r() - 0.5));
      phase += 2 * Math.PI * f / sr;
      let s = 0;
      harm.forEach((a, h) => { s += a * Math.sin((h + 1) * phase); });
      out.push(amp * env * s / harm.reduce((x, y) => x + y, 0) * 2 + bg());
    }
    for (let i = 0; i < gap * sr; i++) out.push(bg());
  });
  return { samples: Float32Array.from(out), sr };
}

function wav(samples, sr) {
  const n = samples.length, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return buf;
}

const TUNE = [0, 2, 4, 5, 7, 5, 4, 2, 0];
const tuneAt = (base) => TUNE.map((d) => base + d);
module.exports = { render, wav, rng, VOICE, WEAK_FUNDAMENTAL, TUNE, tuneAt };
