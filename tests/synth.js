// Synthetic singing for tests: harmonic tones with gentle vibrato, optional breath noise.
// Repeatable (seeded), so a failure always reproduces. No personal recordings are used.
'use strict';
const SR = 22050;

function rng(seed) {
  let s = seed >>> 0 || 1;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const gauss = () => { let t = 0; for (let i = 0; i < 6; i++) t += rnd(); return (t - 3) / Math.sqrt(0.5); };
  return { rnd, gauss };
}

/* melody: MIDI note numbers, each sung for `note` seconds with `gap` seconds between.
   noise: breath and room noise, as a fraction of full scale (0.1 is very breathy; the tone
   itself peaks near 0.4). harm: relative strength of each harmonic. */
function sing(melody, opts) {
  opts = opts || {};
  const sr = opts.sr || SR, note = opts.note || 0.45, gap = opts.gap || 0.25, lead = opts.lead || 0.5;
  const noise = opts.noise || 0, amp = opts.amp || 0.2, harm = opts.harm || [1, 0.5, 0.3, 0.2, 0.1];
  const { gauss } = rng(opts.seed || 11);
  const total = lead + melody.length * (note + gap) + (opts.tail || 0);
  const x = new Float32Array(Math.ceil(total * sr));
  let i = 0;
  const part = (midi, dur) => {
    const n = Math.round(dur * sr), f = midi ? 440 * Math.pow(2, (midi - 69) / 12) : 0;
    let ph = 0;
    for (let k = 0; k < n && i < x.length; k++, i++) {
      const env = Math.min(1, k / 600, (n - k) / 900);
      let v = 0;
      if (f) {
        ph += (2 * Math.PI * f * (1 + 0.01 * Math.sin(2 * Math.PI * 5.3 * k / sr))) / sr;
        harm.forEach((h, j) => { v += h * Math.sin((j + 1) * ph); });
        v *= amp;
      }
      x[i] = (v + noise * gauss() * (f ? 1 : 0.2)) * env;
    }
  };
  part(0, lead);
  for (const m of melody) { part(m, note); part(0, gap); }
  return x;
}

module.exports = { SR, sing };
