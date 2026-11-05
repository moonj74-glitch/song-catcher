// Synthetic, deterministic test audio: voice-like notes (harmonics shaped by vowel resonances),
// creaky fall-offs, microphone bumps, whistles and room noise. No personal recordings are used.
'use strict';
const SR = 44100;
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const VOWELS = {
  a: [[800, 80, 1], [1150, 90, 0.5], [2900, 120, 0.22]],
  e: [[420, 70, 1], [1750, 100, 0.45], [2600, 120, 0.28]],
  i: [[300, 60, 1], [2300, 100, 0.35], [3000, 120, 0.3]],
  o: [[480, 70, 1], [820, 80, 0.6], [2800, 100, 0.15]],
  u: [[330, 60, 1], [720, 60, 0.3], [2500, 170, 0.1]],
};
const formant = (f, fm) => fm.reduce((g, [F, B, W]) => g + W / (1 + ((f - F) / B) ** 2), 0);

function rng(seed) { let s = seed || 7; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }

function buffer(seconds) { return new Float32Array(Math.ceil(seconds * SR)); }

// A sung note: midi pitch, vowel, optional vibrato depth (semitones) and phone-style high-pass (Hz).
function voice(out, t0, dur, midi, opts) {
  const o = Object.assign({ v: 'a', vib: 0.3, hp: 0, amp: 0.25 }, opts || {});
  const f0 = mtof(midi), H = Math.floor(5000 / f0), fm = VOWELS[o.v];
  const amps = [];
  for (let k = 1; k <= H; k++) { let a = formant(k * f0, fm) * k ** -0.3; if (o.hp && k * f0 < o.hp) a *= (k * f0 / o.hp) ** 4; amps.push(a); }
  const s0 = Math.floor(t0 * SR), L = Math.floor(dur * SR);
  let ph = 0;
  for (let i = 0; i < L && s0 + i < out.length; i++) {
    const t = i / SR;
    const f = f0 * 2 ** ((o.vib * Math.min(1, Math.max(0, (t - 0.15) / 0.2)) * Math.sin(2 * Math.PI * 5.5 * t)) / 12);
    ph += (2 * Math.PI * f) / SR;
    let s = 0;
    for (let k = 0; k < H; k++) s += amps[k] * Math.sin((k + 1) * ph);
    out[s0 + i] += o.amp * Math.min(1, t / 0.04) * Math.min(1, (L - i) / (0.06 * SR)) * s;
  }
}
// Creaky voice (vocal fry): irregular glottal pulses around `rate` per second.
function creak(out, t0, dur, rate, seed) {
  const r = rng(seed || 11);
  let t = t0;
  while (t < t0 + dur) {
    const s0 = Math.floor(t * SR);
    for (let i = 0; i < 0.012 * SR && s0 + i < out.length; i++) {
      const tt = i / SR;
      out[s0 + i] += 0.18 * Math.exp(-tt / 0.003) * Math.sin(2 * Math.PI * 700 * tt) + 0.12 * Math.exp(-tt / 0.006) * Math.sin(2 * Math.PI * 300 * tt);
    }
    t += (1 / rate) * (0.9 + 0.2 * r());
  }
}
// A bump to the microphone: a low, quickly decaying thud.
function bump(out, t0) {
  const s0 = Math.floor(t0 * SR);
  for (let i = 0; i < 0.25 * SR && s0 + i < out.length; i++) { const t = i / SR; out[s0 + i] += 0.5 * Math.exp(-t / 0.08) * Math.sin(2 * Math.PI * 72 * t); }
}
function whistle(out, t0, dur, midi) {
  const f = mtof(midi), s0 = Math.floor(t0 * SR);
  for (let i = 0; i < dur * SR && s0 + i < out.length; i++) { const t = i / SR; out[s0 + i] += 0.3 * Math.min(1, t / 0.03) * Math.min(1, (dur - t) / 0.05) * Math.sin(2 * Math.PI * f * t); }
}
function noise(out, amp, seed) { const r = rng(seed || 5); for (let i = 0; i < out.length; i++) out[i] += amp * (r() * 2 - 1); }

// The reproduction used for the "?" report: a soprano phrase (A4 B4 C#5 D5 | E5 D5 C#5 B4) with a
// creaky fall-off after the first phrase, a microphone bump in the second and light room noise.
const SOPRANO = [69, 71, 73, 74, 76, 74, 73, 71];
const noteStart = (i) => 0.3 + i * 0.5 + (i >= 4 ? 0.8 : 0);
function sopranoWithNoises(opts) {
  const o = Object.assign({ creak: true, bump: true, noise: 0.003 }, opts || {});
  const out = buffer(7);
  SOPRANO.forEach((m, i) => voice(out, noteStart(i), 0.42, m));
  if (o.creak) creak(out, noteStart(3) + 0.42, 0.3, 60);
  if (o.bump) bump(out, 5.2);
  if (o.noise) noise(out, o.noise);
  return out;
}

function wav(samples, sr) {
  const n = samples.length, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr || SR, 24); buf.writeUInt32LE((sr || SR) * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return buf;
}

module.exports = { SR, mtof, VOWELS, buffer, voice, creak, bump, whistle, noise, SOPRANO, noteStart, sopranoWithNoises, wav };
