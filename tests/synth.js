// Synthetic "voice-like" test melodies for checking detection.
const SR = 44100;
function voice(segments, opts = {}) {
  // segments: [{midi, dur, vib, vibRate, gap, slideTo, slideDur, amp, dip}]
  const out = [];
  let phase = 0;
  const harm = opts.harm || [1, 0.5, 0.33, 0.2, 0.12];
  for (const s of segments) {
    const n = Math.round(s.dur * SR);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      let m = s.midi + (s.cents || 0) / 100;
      if (s.slideTo != null && t > s.dur - s.slideDur) m += (s.slideTo - s.midi) * ((t - (s.dur - s.slideDur)) / s.slideDur);
      if (s.vib) m += s.vib * Math.sin(2 * Math.PI * (s.vibRate || 5.5) * t);
      const f = 440 * Math.pow(2, (m - 69) / 12);
      phase += (2 * Math.PI * f) / SR;
      let env = Math.min(1, t / 0.03, (s.dur - t) / 0.03);
      if (s.dip) for (const d of s.dip) { const x = (t - d) / 0.03; env *= 1 - 0.85 * Math.exp(-x * x); }
      let v = 0;
      harm.forEach((h, k) => { v += h * Math.sin((k + 1) * phase); });
      out.push(v * 0.25 * (s.amp || 1) * env);
    }
    const g = Math.round((s.gap || 0) * SR);
    for (let i = 0; i < g; i++) out.push(0);
  }
  const lead = Math.round((opts.lead || 0) * SR);
  const x = new Float32Array(out.length + 2 * lead);
  x.set(out, lead);
  if (opts.noise) for (let i = 0; i < x.length; i++) x[i] += (Math.random() * 2 - 1) * opts.noise;
  // mains hum: 60 Hz with its third harmonic, as picked up near a charger or power lead
  if (opts.hum) for (let i = 0; i < x.length; i++) x[i] += opts.hum * (Math.sin(2 * Math.PI * 60 * i / SR) + 0.5 * Math.sin(2 * Math.PI * 180 * i / SR));
  return x;
}
module.exports = { voice, SR };
