// Synthetic singing that behaves more like a phone recording than synth.js does: a voice with
// vowel formants, vibrato, jitter and breath noise, an optional phone-style low cut, and the
// background sounds real recordings pick up (mains hum, a chirp). Everything is generated here;
// no recordings of real people are used.
const SR = 44100;
function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296); }
// notes: [{ midi, dur }]; the voice starts after `lead` seconds of silence
function sing(notes, opt) {
  opt = Object.assign({ vib: 0.25, jitter: 0.004, breath: 0.03, hp: 0, formants: [730, 1090, 2440], tilt: 1, gap: 0.06, lead: 0.15, tail: 0.15, seed: 7 }, opt || {});
  const rnd = rng(opt.seed);
  const total = opt.lead + notes.reduce((s, n) => s + n.dur, 0) + opt.tail;
  const x = new Float32Array(Math.floor(total * SR));
  let t0 = opt.lead, phase = 0;
  for (const nt of notes) {
    const s0 = Math.floor(t0 * SR), s1 = Math.floor((t0 + nt.dur - opt.gap) * SR);
    const f0 = 440 * Math.pow(2, (nt.midi - 69) / 12);
    for (let i = s0; i < s1; i++) {
      const tt = (i - s0) / SR;
      const f = f0 * Math.pow(2, (opt.vib * Math.sin(2 * Math.PI * 5.5 * tt)) / 12) * (1 + opt.jitter * (rnd() - 0.5));
      phase += f / SR;
      let v = 0;
      for (let h = 1; h * f < 8000; h++) {
        let g = 0.15;
        for (const F of opt.formants) g += 1 / (1 + Math.pow((h * f - F) / (0.12 * F), 2));
        v += Math.pow(h, -opt.tilt) * g * Math.sin(2 * Math.PI * h * phase);
      }
      x[i] += 0.3 * Math.min(1, tt / 0.03, (s1 - i) / SR / 0.04) * v + opt.breath * (rnd() - 0.5);
    }
    t0 += nt.dur;
  }
  if (opt.hp) for (let pass = 0; pass < 2; pass++) { // a phone microphone's low cut
    const rc = 1 / (2 * Math.PI * opt.hp), al = rc / (rc + 1 / SR);
    let py = 0, px = 0;
    for (let i = 0; i < x.length; i++) { const y = al * (py + x[i] - px); px = x[i]; py = y; x[i] = y; }
  }
  return x;
}
// mains hum at f Hz: gains[h] is the strength of overtone h+1
function hum(x, f, amp, gains) {
  gains = gains || [1, 0.5, 0.3];
  for (let i = 0; i < x.length; i++) {
    let v = 0;
    gains.forEach((g, h) => { if (g) v += g * Math.sin(2 * Math.PI * f * (h + 1) * (i / SR) + h); });
    x[i] += amp * v;
  }
  return x;
}
function tone(x, t0, dur, f, amp) {
  for (let i = Math.floor(t0 * SR); i < Math.min(x.length, Math.floor((t0 + dur) * SR)); i++) x[i] += amp * Math.sin((2 * Math.PI * f * i) / SR) * Math.min(1, (i / SR - t0) / 0.01);
  return x;
}
function concat(a, b) { const y = new Float32Array(a.length + b.length); y.set(a); y.set(b, a.length); return y; }
const MARY = [64, 62, 60, 62, 64, 64, 64, 62, 62, 62, 64, 67, 67, 64, 62, 60, 62, 64, 64, 64, 64, 62, 62, 64, 62, 60];
const melody = (midis, dur) => midis.map((m) => ({ midi: m, dur: dur || 0.45 }));
module.exports = { SR, sing, hum, tone, concat, MARY, melody };
