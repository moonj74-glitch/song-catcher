/* Song Catcher — melody detection, guitar fingering and file helpers.
   Plain JavaScript with no dependencies. Works in the browser (window.SC)
   and in Node (module.exports) so it can be tested. */
(function (root) {
  'use strict';
  const SC = {};
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  SC.ANALYSIS_RATE = 22050;
  SC.STANDARD_TUNING = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4, low to high
  SC.STRING_LABELS = ['E', 'A', 'D', 'G', 'B', 'e'];
  SC.MAX_FRET = 15;

  SC.midiName = function (m) {
    if (m == null || !isFinite(m)) return '?';
    const r = Math.round(m);
    return NAMES[((r % 12) + 12) % 12] + (Math.floor(r / 12) - 1);
  };
  SC.pitchClass = function (m) { return NAMES[((Math.round(m) % 12) + 12) % 12]; };

  /* ---------- audio preparation ---------- */
  SC.resample = function (x, sr, target) {
    // A damaged file can hold samples that are not numbers; one would spoil every sample after it.
    for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i])) { x = Float32Array.from(x, (v) => (Number.isFinite(v) ? v : 0)); break; }
    if (Math.abs(sr - target) < 1) return Float32Array.from(x);
    const ratio = sr / target;
    let y = x;
    const w = Math.max(1, Math.round(ratio));
    if (w > 1) { // simple box low-pass before decimating
      y = new Float32Array(x.length);
      let acc = 0;
      for (let i = 0; i < x.length; i++) {
        acc += x[i];
        if (i >= w) acc -= x[i - w];
        y[i] = acc / Math.min(i + 1, w);
      }
    }
    const n = Math.floor(x.length / ratio);
    const out = new Float32Array(n);
    const shift = (w - 1) / 2;
    for (let i = 0; i < n; i++) {
      const pos = Math.min(y.length - 1, i * ratio + shift);
      const i0 = Math.floor(pos), f = pos - i0;
      const a = y[i0], b = y[Math.min(y.length - 1, i0 + 1)];
      out[i] = a + (b - a) * f;
    }
    return out;
  };

  SC.mixToMono = function (channels) {
    if (channels.length === 1) return channels[0];
    const n = channels[0].length, out = new Float32Array(n);
    for (const ch of channels) for (let i = 0; i < n; i++) out[i] += ch[i] / channels.length;
    return out;
  };

  /* ---------- pitch measurement (YIN) ---------- */
  function yinFrame(buf, off, N, tauMin, tauMax, d, thresh) {
    const W = N - tauMax;
    d[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      let s = 0;
      for (let j = 0; j < W; j++) { const v = buf[off + j] - buf[off + j + tau]; s += v * v; }
      running += s;
      d[tau] = running > 0 ? (s * tau) / running : 1;
    }
    let found = -1;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (d[tau] < thresh) {
        while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++;
        found = tau; break;
      }
    }
    if (found < 0) {
      let mn = Infinity;
      for (let t = tauMin; t <= tauMax; t++) if (d[t] < mn) { mn = d[t]; found = t; }
    }
    // In breathy or noisy singing no dip is clearly deepest: the dips at two, three or more times
    // the true period are about as deep as the true one, and which of them is deepest is close to
    // chance. Taking it reads the note one or more octaves (or an octave and a fifth) too low,
    // which scatters a melody across far more range than was sung, and then the guitar tab cannot
    // place every note (shown as ?). High notes have the same trouble for another reason: their
    // period is only ten or so samples, so a period that falls between two samples looks shallower
    // than twice the period, which lands nearer a whole sample. So take the first dip that is
    // nearly as deep as the chosen one, or clear of the threshold, judging each dip at its
    // estimated bottom between samples. Clean, steady notes are not affected: their first dip is
    // already the deepest by far.
    {
      const depth = (t) => {
        const a = d[t - 1], b = d[t], c = d[t + 1], den = a - 2 * b + c;
        return t > 1 && t < tauMax && den > 0 ? Math.max(0, b - ((a - c) * (a - c)) / (8 * den)) : b;
      };
      const lim = Math.max(depth(found) * 1.15 + 0.01, thresh);
      for (let t = Math.max(tauMin, 2); t < found; t++) {
        if (d[t] <= d[t - 1] && d[t] <= d[t + 1] && depth(t) <= lim) { found = t; break; }
      }
    }
    let tau = found;
    if (found > 1 && found < tauMax) {
      const a = d[found - 1], b = d[found], c = d[found + 1];
      const den = a - 2 * b + c;
      if (den !== 0) tau = found + (0.5 * (a - c)) / den;
    }
    return { tau: tau, ap: d[found] };
  }

  /* One short stretch of sound -> its pitch, for the tuner: YIN at the microphone's own sample
     rate, refined on the raw difference curve (more exact than the smoothed one). Returns
     { freq, clarity (0..1), rms } or null when there is no clear pitch. */
  SC.pitchFrame = function (buf, sr, opts) {
    opts = opts || {};
    const N = buf.length, minF = opts.minF || 60, maxF = opts.maxF || 1400;
    const tauMin = Math.max(2, Math.floor(sr / maxF)), tauMax = Math.min(Math.floor(N / 2), Math.ceil(sr / minF));
    if (tauMax <= tauMin + 2) return null;
    let s = 0, mean = 0;
    for (let i = 0; i < N; i++) mean += buf[i];
    mean /= N;
    for (let i = 0; i < N; i++) s += (buf[i] - mean) * (buf[i] - mean);
    const rms = Math.sqrt(s / N);
    if (rms < (opts.minRms || 0.002)) return null;
    const W = N - tauMax, d = new Float64Array(tauMax + 2), dn = new Float64Array(tauMax + 2);
    let running = 0;
    dn[0] = 1;
    for (let tau = 1; tau <= tauMax + 1 && tau + W <= N; tau++) {
      let acc = 0;
      for (let j = 0; j < W; j++) { const v = buf[j] - buf[j + tau]; acc += v * v; }
      d[tau] = acc; running += acc;
      dn[tau] = running > 0 ? (acc * tau) / running : 1;
    }
    const thresh = opts.threshold || 0.12;
    let found = -1;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (dn[tau] < thresh) { while (tau + 1 <= tauMax && dn[tau + 1] < dn[tau]) tau++; found = tau; break; }
    }
    if (found < 0) return null;
    let tau = found;
    const a = d[found - 1], b = d[found], c = d[found + 1], den = a - 2 * b + c;
    if (found > 1 && found < tauMax && den > 0) tau = found + (0.5 * (a - c)) / den;
    return { freq: sr / tau, clarity: Math.max(0, 1 - dn[found]), rms };
  };

  function median(arr) {
    if (!arr.length) return NaN;
    const s = Array.from(arr).sort((a, b) => a - b);
    const k = s.length >> 1;
    return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
  }
  SC.median = median;

  const tick = () => new Promise((r) => setTimeout(r, 0));

  /* Measure pitch over the whole recording.
     Returns per-frame arrays: time, midi (NaN when unvoiced), rms, aperiodicity. */
  SC.measure = async function (x, sr, opts, onProgress) {
    opts = opts || {};
    const N = opts.frame || 1024;
    const hop = opts.hop || 256;
    const minF = opts.minF || 60, maxF = opts.maxF || 3400; // up to a high whistle (G#7)
    const tauMin = Math.max(2, Math.floor(sr / maxF));
    const tauMax = Math.min(N - 64, Math.ceil(sr / minF));
    const nFrames = Math.max(0, Math.floor((x.length - N) / hop) + 1);
    const t = new Float32Array(nFrames), m = new Float32Array(nFrames).fill(NaN);
    const rms = new Float32Array(nFrames), ap = new Float32Array(nFrames).fill(1);
    for (let i = 0; i < nFrames; i++) {
      if(i%150===0) { if(opts.shouldCancel && opts.shouldCancel()) throw new Error('Analysis cancelled'); await tick(); }
      const off = i * hop;
      // Loudness around the frame's own average: a microphone's constant offset (DC) would
      // otherwise fill in the dips between repeated notes and join them.
      let mu = 0;
      for (let j = 0; j < N; j++) mu += x[off + j];
      mu /= N;
      let s = 0;
      for (let j = 0; j < N; j++) { const v = x[off + j] - mu; s += v * v; }
      rms[i] = Math.sqrt(s / N);
      t[i] = (off + N / 2) / sr;
    }
    const ref = (function () { const s = Array.from(rms).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length * 0.95)] : 0; })();
    const gate = Math.max(0.0015, ref * (opts.gate || 0.07));
    const d = new Float32Array(tauMax + 1);
    for (let i = 0; i < nFrames; i++) {
      if(opts.shouldCancel && opts.shouldCancel()) throw new Error('Analysis cancelled');
      if (rms[i] >= gate) {
        const r = yinFrame(x, i * hop, N, tauMin, tauMax, d, 0.15);
        ap[i] = r.ap;
        if (r.ap < (opts.voicing || 0.3) && r.tau > 0) {
          const f = sr / r.tau;
          if (f >= minF && f <= maxF) m[i] = 69 + 12 * Math.log2(f / 440);
        }
      }
      if (i % 150 === 149) { if (onProgress) onProgress(i / nFrames); await tick(); }
    }
    // A steady background tone (mains hum, an appliance) is perfectly periodic, so in the pauses
    // it reads as very confident "notes", usually far from the melody (60 Hz hum is B1, below the
    // guitar). Readings at its pitch that are not clearly louder than it are dropped.
    const background = SC.steadyTone(m, rms, ref, hop / sr);
    if (background) {
      for (let i = 0; i < nFrames; i++) {
        if (!isNaN(m[i]) && Math.abs(m[i] - background.midi) < 0.3 && rms[i] < 3 * background.rms) { m[i] = NaN; background.frames++; }
      }
    }
    return { t, m, rms, ap, hop: hop / sr, frameLen: N / sr, gate, background };
  };

  /* A steady background tone among the quiet readings, or null. A voice always moves a little
     (vibrato, drift, jitter: well over 4 cents) and swells and fades; hum and appliance tones hold
     one pitch at one loudness from the first moment of the recording to the last. To count as
     background the tone must be quiet (under 35% of the loud level), held within 4 cents for at
     least a quarter of a second in all, keep its loudness within 20%, and either sit on a mains
     frequency (50 or 60 Hz or a low harmonic) or be heard in at least three separate stretches,
     one of them in the first or last tenth of the recording (before or after the singing). */
  const MAINS = [50, 60, 100, 120, 150, 180, 200, 240];
  SC.steadyTone = function (m, rms, ref, hopSec) {
    const quiet = [];
    for (let i = 0; i < m.length; i++) if (!isNaN(m[i]) && rms[i] < 0.35 * ref) quiet.push(i);
    if (!quiet.length) return null;
    const bins = new Map();
    for (const i of quiet) { const b = Math.round(m[i] * 10); bins.set(b, (bins.get(b) || 0) + 1); }
    let best = 0, bestN = 0;
    for (const [b, c] of bins) { const n = c + (bins.get(b - 1) || 0) + (bins.get(b + 1) || 0); if (n > bestN) { bestN = n; best = b; } }
    const at = quiet.filter((i) => Math.abs(m[i] - best / 10) < 0.15);
    if (at.length * hopSec < 0.25) return null;
    const midi = median(at.map((i) => m[i]));
    if (median(at.map((i) => Math.abs(m[i] - midi))) > 0.04) return null;
    const loud = at.map((i) => rms[i]).sort((a, b) => a - b);
    const q = (p) => loud[Math.floor(p * (loud.length - 1))];
    if (q(0.9) > 1.2 * q(0.1)) return null;     // swells and fades: a voice, not a background
    let stretches = 0;
    for (let j = 0; j < at.length; j++) if (j === 0 || at[j] - at[j - 1] > 5) stretches++;
    const edge = at[0] < 0.1 * m.length || at[at.length - 1] > 0.9 * m.length;
    const hz = 440 * Math.pow(2, (midi - 69) / 12);
    const mains = MAINS.some((f) => Math.abs(hz / f - 1) < 0.015);
    if (!mains && !(stretches >= 3 && edge)) return null;
    return { midi, hz: Math.round(hz * 10) / 10, rms: median(at.map((i) => rms[i])), mains, frames: 0 };
  };

  /* ---------- turning pitch readings into notes ---------- */
  SC.segment = function (meas, opts) {
    opts = opts || {};
    const { m, rms, ap, t } = meas;
    const n = m.length;
    const minDur = opts.minDur || 0.07;
    const hop = meas.hop;
    // 1. median-filter pitch inside voiced stretches to remove octave blips
    const mf = new Float32Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      if (isNaN(m[i])) continue;
      const w = [];
      for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < n && !isNaN(m[k])) w.push(m[k]);
      mf[i] = median(w);
    }
    // 2. voiced runs (bridge gaps of up to 2 frames)
    const runs = [];
    let s = -1, lastV = -10;
    for (let i = 0; i < n; i++) {
      if (!isNaN(mf[i])) {
        if (s < 0) s = i;
        else if (i - lastV > 3) { runs.push([s, lastV]); s = i; }
        lastV = i;
      }
    }
    if (s >= 0) runs.push([s, lastV]);
    // 3. split each run where the pitch moves to a new note. Singers move the pitch without
    //    starting a new note all the time: vibrato (often half a semitone or more each way),
    //    scooping up into a note, sliding between notes, falling off the end of one. So a split
    //    needs the pitch to leave the current note AND settle on a level at least 3/4 of a
    //    semitone away, judged over about one vibrato cycle. The cut goes where the singer
    //    re-attacked during the move, or else halfway through it.
    const W = 7; // frames each side, about 170 ms: one vibrato cycle
    const sm = new Float32Array(n); // loudness, lightly smoothed
    for (let i = 0; i < n; i++) sm[i] = (rms[Math.max(0, i - 1)] + rms[i] + rms[Math.min(n - 1, i + 1)]) / 3;
    const span = Math.max(4, Math.round(0.15 / hop));
    const minFrames = Math.max(2, Math.round(minDur / hop));
    // How clear a dip in loudness frame k is, compared with the loudest moments around it
    // (between frames lo and hi): 0 when it is not a re-attack.
    const dipDepth = (k, lo, hi) => {
      if (k <= lo || k >= hi || !(sm[k] <= sm[k - 1] && sm[k] <= sm[k + 1])) return 0;
      let mb = 0, ma = 0;
      for (let j = Math.max(lo, k - span); j < k; j++) mb = Math.max(mb, sm[j]);
      for (let j = k + 1; j <= Math.min(hi, k + span); j++) ma = Math.max(ma, sm[j]);
      const r = Math.min(mb, ma);
      return r > 0 && sm[k] < 0.55 * r ? 1 - sm[k] / r : 0;
    };
    let segs = [];
    for (const [a, b] of runs) {
      const ps = new Float32Array(b - a + 1).fill(NaN); // pitch with vibrato smoothed out
      for (let i = a; i <= b; i++) {
        if (isNaN(mf[i])) continue;
        let sum = 0, c = 0;
        for (let k = Math.max(a, i - W); k <= Math.min(b, i + W); k++) if (!isNaN(mf[k])) { sum += mf[k]; c++; }
        ps[i - a] = sum / c;
      }
      const P = (i) => ps[i - a];
      const pc = new Float32Array(b - a + 1).fill(NaN); // lightly smoothed pitch (about 80 ms), to place cuts
      for (let i = a; i <= b; i++) {
        if (isNaN(mf[i])) continue;
        let sum = 0, c = 0;
        for (let k = Math.max(a, i - 3); k <= Math.min(b, i + 3); k++) if (!isNaN(mf[k])) { sum += mf[k]; c++; }
        pc[i - a] = sum / c;
      }
      // Does arr (the pitch, or the smoothed pitch) stay within tol of frame k for the next `count`
      // readings, up to frame lim? A held note does, in the pitch itself or, with wide vibrato, in
      // the smoothed pitch. Scoops and slides move too fast for either.
      const still = (arr, k, lim, tol, count) => {
        count = count || 4;
        if (isNaN(arr(k))) return false;
        let c = 0;
        for (let j = k + 1; j <= lim && c < count; j++) { if (isNaN(arr(j))) continue; c++; if (Math.abs(arr(j) - arr(k)) > tol) return false; }
        return c === count;
      };
      const M = (i) => mf[i];
      // the first moment from i0 on where the pitch holds still at least half a semitone away from L1
      const settle = (i0, L1) => {
        for (let k = i0; k <= b; k++) {
          if ((still(M, k, b, 0.2) && Math.abs(mf[k] - L1) >= 0.5) || (still(P, k, b, 0.12) && Math.abs(P(k) - L1) >= 0.5)) return k;
        }
        return -1;
      };
      // Does the stretch from s to e (exclusive) hold one pitch for as long as the shortest note?
      // The smoothed pitch only counts where its whole window lies inside the stretch, so a
      // neighbouring note cannot help.
      const hc = minFrames - 1;
      const heldBetween = (s, e) => {
        for (let k = s; k < e; k++) if (still(M, k, e - 1, 0.2, hc) || (k - W >= s && k + hc + W < e && still(P, k, e - 1, 0.12, hc))) return true;
        return false;
      };
      // The level the pitch settles on from frame k: normally the median over the next vibrato
      // cycle. But a quick note, held steady for at least the shortest note and followed by another
      // steady pitch that it does not come back from, is a note of its own and must not be mixed
      // with the next one. (Vibrato swings to the other side and comes back within a cycle.)
      const levelFrom = (k) => {
        const held = []; let e = k;
        for (let j = k; j <= b && held.length <= 2 * W; j++) { if (isNaN(mf[j])) continue; if (Math.abs(mf[j] - mf[k]) > 0.25) break; held.push(mf[j]); e = j; }
        if (held.length > hc) {
          const h = median(held);
          let other = -1;
          for (let j = e + 1; j <= Math.min(b, k + 2 * W + hc) && other < 0; j++) if (still(M, j, b, 0.2, hc) && Math.abs(mf[j] - h) >= 0.5) other = j;
          if (other >= 0) {
            let back = false;
            for (let j = other + hc; j <= Math.min(b, k + 3 * W + hc) && !back; j++) back = !isNaN(mf[j]) && Math.abs(mf[j] - h) <= 0.25;
            if (!back) return h;
          }
        }
        const w = []; for (let j = k; j <= Math.min(b, k + 2 * W); j++) if (!isNaN(mf[j])) w.push(mf[j]);
        return median(w);
      };
      // The current note: its pitch readings (vals) and smoothed readings (valsP). Readings away
      // from the note are left out, so the first moments of a new note cannot drag its level
      // towards the new one before the move is confirmed.
      let start = a, vals = [], valsP = [], dev = 0, devStart = -1;
      const add = (j) => { if (!isNaN(mf[j])) { vals.push(mf[j]); valsP.push(P(j)); } };
      for (let i = a; i <= b; i++) {
        if (isNaN(mf[i])) continue;
        const refP = valsP.length >= 3 ? median(valsP.slice(-30)) : NaN, refM = vals.length >= 3 ? median(vals.slice(-30)) : NaN;
        // Away from the note: the smoothed pitch has moved half a semitone, or (for a quick note,
        // which smoothing blurs) the pitch has moved 3/4 of a semitone and the smoothed pitch has
        // started to follow. A vibrato swing never moves the smoothed pitch, so it never counts.
        const dP = P(i) - refP, dM = mf[i] - refM;
        const away = !isNaN(refP) && (Math.abs(dP) > 0.5 || (Math.abs(dM) > 0.75 && Math.abs(dP) > 0.3 && dM * dP > 0));
        if (away) { if (dev === 0) devStart = i; dev++; } else { dev = 0; add(i); }
        if (dev < 4) continue;
        dev = 0;
        // The current note's level. Until a whole vibrato cycle of it has been heard, the first
        // readings may all sit on one side of a swing, so judge it over its first cycle instead.
        let L1 = median(vals.slice(-30));
        if (vals.length <= 2 * W) { const w = []; for (let j = start; j <= Math.min(b, start + 2 * W); j++) if (!isNaN(mf[j])) w.push(mf[j]); L1 = median(w); }
        const k = settle(devStart, L1);
        const keep = (to) => { for (let j = devStart; j <= to; j++) add(j); i = to; };
        if (k < 0) { keep(i); continue; } // never settles anywhere else: a fall-off or a wobble, part of this note
        const L2 = levelFrom(k);
        if (Math.abs(L2 - L1) < 0.75) { keep(Math.max(i, k)); continue; } // came back: vibrato or a wobble
        // the cut: where the fewest readings would fall on the wrong side (halfway through a slide)
        const lo = Math.max(start + 1, devStart - 2 * W), hi = Math.max(devStart, k);
        const nearNew = (j) => Math.abs(pc[j - a] - L2) < Math.abs(pc[j - a] - L1);
        let err = 0, cut = lo, least = Infinity;
        for (let j = lo; j <= hi; j++) if (!isNaN(mf[j]) && !nearNew(j)) err++;
        for (let j = lo; j <= hi; j++) {
          if (err < least) { least = err; cut = j; }
          if (!isNaN(mf[j])) err += nearNew(j) ? 1 : -1;
        }
        // A re-attack shortly before the cut is where the new note began (a scoop into it), unless
        // the old note was held on after it for over a tenth of a second: then it was sung again.
        let dip = -1, deepest = 0;
        for (let j = lo; j < cut; j++) { const d = dipDepth(j, start, b); if (d > deepest) { deepest = d; dip = j; } }
        if (dip >= 0) {
          let oldHeld = false;
          for (let j = dip; j < cut && !oldHeld; j++) {
            oldHeld = (still(M, j, cut - 1, 0.2, 9) && Math.abs(mf[j] - L1) < 0.5) ||
              (j - W >= dip && j + hc + W < cut && still(P, j, cut - 1, 0.12, hc) && Math.abs(P(j) - L1) < 0.5);
          }
          if (!oldHeld) cut = dip;
        }
        // what came before the move never held a pitch: a scoop into this note, not a note of its own
        if (heldBetween(start, cut)) { segs.push({ a: start, b: cut - 1, why: 'pitch' }); start = cut; }
        vals = []; valsP = [];
        for (let j = k; j <= Math.max(i, k); j++) if (Math.abs(mf[j] - L2) <= 0.75) add(j);
        i = Math.max(i, k);
      }
      segs.push({ a: start, b: b, why: 'end' });
    }
    // 4. split repeated notes at clear dips in loudness
    const split2 = [];
    for (const sg of segs) {
      let cur = sg.a;
      for (let k = sg.a + minFrames; k <= sg.b - minFrames; k++) {
        if (k - cur < minFrames) continue;
        if (dipDepth(k, cur, sg.b) > 0) {
          split2.push({ a: cur, b: k - 1, why: 'artic' });
          cur = k + 1;
        }
      }
      split2.push({ a: cur, b: sg.b, why: sg.why });
    }
    segs = split2;
    // 5. describe each segment
    const describe = (sg) => {
      const vals = [];
      let conf = 0, cn = 0;
      for (let k = sg.a; k <= sg.b; k++) if (!isNaN(mf[k])) { vals.push(mf[k]); conf += 1 - ap[k]; cn++; }
      let core = vals;
      if (vals.length >= 6) core = vals.slice(Math.floor(vals.length * 0.2), Math.ceil(vals.length * 0.85));
      // does it hold one pitch anywhere for as long as the shortest note, or only glide?
      let held = false;
      for (let k = 0; k + minFrames - 1 < vals.length && !held; k++) {
        held = true;
        for (let j = k + 1; j < k + minFrames; j++) if (Math.abs(vals[j] - vals[k]) > 0.2) { held = false; break; }
      }
      return {
        a: sg.a, b: sg.b, why: sg.why,
        start: t[sg.a] - hop / 2, end: t[sg.b] + hop / 2,
        raw: median(core), conf: cn ? conf / cn : 0, nv: vals.length, held,
        first: median(vals.slice(0, 3)), last: median(vals.slice(-3)),
        lo: vals.reduce((x, v) => Math.min(x, v), Infinity), hi: vals.reduce((x, v) => Math.max(x, v), -Infinity),
      };
    };
    let notes = segs.filter((sg) => sg.b >= sg.a).map(describe).filter((x) => x.nv > 0);
    // 5b. A short piece that never holds a pitch, only glides steadily, belongs to the note it
    //     glides into (a scoop, even with a fresh attack after it) or away from (a fall-off).
    for (let i = 0; i < notes.length; i++) {
      const g = notes[i], prev = notes[i - 1], next = notes[i + 1];
      if (g.held || g.end - g.start > 0.25) continue;
      const move = Math.abs(g.last - g.first);
      if (move < 0.4 || g.hi - g.lo > move + 0.3) continue; // not a steady glide
      const close = (o, gap) => o && gap < 0.08 + 1e-6;
      if (close(next, next && next.start - g.end) && Math.abs(g.last - next.raw) < 0.6 && Math.abs(g.first - next.raw) > Math.abs(g.last - next.raw)) {
        next.start = g.start; notes.splice(i, 1); i--;
      } else if (close(prev, prev && g.start - prev.end) && Math.abs(g.first - prev.raw) < 0.6 && Math.abs(g.last - prev.raw) > Math.abs(g.first - prev.raw)) {
        prev.end = g.end; notes.splice(i, 1); i--;
      }
    }
    // 6. absorb very short pieces (slides, scoops) into a neighbour, or drop them
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < notes.length; i++) {
        const nt = notes[i];
        if (nt.end - nt.start >= minDur) continue;
        const prev = notes[i - 1], next = notes[i + 1];
        const near = (o) => o && Math.abs(o.start - nt.end) < 3 * hop + 0.001 || (o && Math.abs(nt.start - o.end) < 3 * hop + 0.001);
        let target = null;
        if (near(prev) && Math.abs(prev.raw - nt.raw) < 1.5) target = prev;
        if (near(next) && Math.abs(next.raw - nt.raw) < 1.5 && (!target || Math.abs(next.raw - nt.raw) < Math.abs(prev.raw - nt.raw))) target = next;
        if (target) {
          target.start = Math.min(target.start, nt.start);
          target.end = Math.max(target.end, nt.end);
        }
        notes.splice(i, 1); changed = true; break;
      }
    }
    // 7. tuning: how far the singer is from concert pitch. Unaccompanied singers often drift
    //    slowly sharp or flat, so each note is judged against the singer's tuning around that
    //    moment (notes within a few seconds), not one figure for the whole recording.
    //    Offsets are averaged on a circle, so +45 and -45 cents are not mistaken for 0.
    const tuning = SC.globalTuning(notes);
    const local = SC.localTuning(notes);
    notes.forEach((nt, i) => {
      nt.midi = Math.round(nt.raw - local[i]);
      nt.cents = Math.round((nt.raw - local[i] - nt.midi) * 100);
    });
    // 7b. brief octave mistakes: pitch trackers sometimes read a breathy moment an octave
    //     too high or low. A very short piece exactly an octave away from the note it sits
    //     inside (same note on both sides, no gap), or at the very start or end of a note,
    //     is folded back to that note so it joins it.
    const touching = (a, b) => a && b && b.start - a.end < 2 * hop + 0.001;
    for (let i = 0; i < notes.length; i++) {
      const b = notes[i], a = notes[i - 1], c = notes[i + 1];
      if (b.end - b.start >= 0.2) continue;
      const octaveFrom = (o) => o && Math.abs(b.midi - o.midi) % 12 === 0 && b.midi !== o.midi && Math.abs(b.midi - o.midi) <= 24;
      const inside = touching(a, b) && touching(b, c) && a.midi === c.midi && octaveFrom(a);
      const atStart = !touching(a, b) && touching(b, c) && octaveFrom(c) && b.end - b.start < 0.15 && c.end - c.start > b.end - b.start;
      const atEnd = touching(a, b) && !touching(b, c) && octaveFrom(a) && b.end - b.start < 0.15 && a.end - a.start > b.end - b.start;
      // Only the pitch is corrected. Whether pieces then join is left to step 8, which joins
      // only across pitch changes, never across a re-attack, so repeated notes stay separate.
      if (inside || atEnd) b.midi = a.midi;
      else if (atStart) b.midi = c.midi;
    }
    // 8. join neighbours that ended up on the same note without a real re-attack.
    //    A clear dip in loudness right at the join is a re-attack (a repeated note), so no join.
    const t0 = t.length ? t[0] : 0;
    const dipAt = (time) => {
      const k = Math.round((time - t0) / hop);
      let lo = Infinity, before = 0, after = 0;
      for (let j = k - 2; j <= k + 2; j++) if (j >= 0 && j < n) lo = Math.min(lo, sm[j]);
      for (let j = k - 13; j <= k - 4; j++) if (j >= 0 && j < n) before = Math.max(before, sm[j]);
      for (let j = k + 4; j <= k + 13; j++) if (j >= 0 && j < n) after = Math.max(after, sm[j]);
      return isFinite(lo) && before > 0 && after > 0 && lo < 0.55 * Math.min(before, after);
    };
    const out = [];
    for (const nt of notes) {
      const p = out[out.length - 1];
      if (p && p.midi === nt.midi && nt.start - p.end < 2 * hop + 0.001 && p.why === 'pitch' && !dipAt(nt.start)) {
        p.end = nt.end; p.why = nt.why; continue;
      }
      out.push(nt);
    }
    return {
      notes: out.map((nt) => ({
        start: +nt.start.toFixed(3), end: +nt.end.toFixed(3), midi: nt.midi,
        cents: nt.cents, conf: +nt.conf.toFixed(2), edited: false,
      })),
      tuningCents: Math.round(tuning * 100),
      driftCents: local.length ? Math.round((Math.max.apply(null, local) - Math.min.apply(null, local)) * 100) : 0,
    };
  };

  /* Average of fractional offsets (in semitones, -0.5..0.5) on a circle, weighted. */
  function circMean(items) {
    let x = 0, y = 0;
    for (const [o, w] of items) { x += w * Math.cos(2 * Math.PI * o); y += w * Math.sin(2 * Math.PI * o); }
    if (Math.hypot(x, y) < 1e-9) return 0;
    return Math.atan2(y, x) / (2 * Math.PI);
  }
  const fracOff = (raw) => raw - Math.round(raw);
  const wrapOff = (d) => d - Math.round(d);
  /* One tuning figure for the whole recording (shown to the person). */
  SC.globalTuning = function (notes) {
    if (!notes.length) return 0;
    return circMean(notes.map((n) => [fracOff(n.raw), Math.max(0.01, n.end - n.start)]));
  };
  /* Tuning around each note. First the singer's offset is followed note by note in time order,
     always taking the reading closest to the recent trend, so a slow drift of more than half a
     semitone is followed instead of jumping a semitone. Then it is smoothed over about two
     seconds either way, giving less say to notes far from the local average (slides, a bent
     blue note), so one odd note does not pull its neighbours. */
  SC.localTuning = function (notes, sigma) {
    sigma = sigma || 2;
    const n = notes.length;
    if (!n) return [];
    if(n>20000 || !Number.isFinite(sigma) || sigma<=0 || sigma>10) throw new Error('Pitch analysis exceeds safe limits');
    const mid = notes.map((x) => (x.start + x.end) / 2);
    if(mid.some((x,i)=>!Number.isFinite(x) || (i && x<mid[i-1]))) throw new Error('Pitch notes must be in time order');
    const dur = notes.map((x) => Math.max(0.01, x.end - x.start));
    const off = notes.map((x) => fracOff(x.raw));
    // starting point: the circular average of the first two seconds
    let trend = circMean(notes.filter((x, i) => mid[i] - mid[0] < 2).map((x) => [fracOff(x.raw), Math.max(0.01, x.end - x.start)]));
    const u = new Array(n);
    for (let i = 0; i < n; i++) {
      u[i] = trend + wrapOff(off[i] - trend);
      const a = 1 - Math.exp(-dur[i] / 1.5);
      trend += a * (u[i] - trend);
    }
    const smooth = (prev) => u.map((_, i) => {
      let sw = 0, sv = 0;
      // Six sigma retains the useful Gaussian weight; a fixed neighbour cap also bounds
      // deliberately dense notes. Ordinary detected notes use fewer than this many.
      for (let j = Math.max(0,i-512); j < Math.min(n,i+513); j++) {
        const dt = mid[j] - mid[i];
        if(Math.abs(dt)>6*sigma) continue;
        let w = dur[j] * Math.exp(-(dt * dt) / (2 * sigma * sigma));
        if (prev && Math.abs(u[j] - prev[i]) > 0.25) w *= 0.15;
        sw += w; sv += w * u[j];
      }
      return sw ? sv / sw : u[i];
    });
    const res = smooth(smooth(null));
    // Anchor to where the singer started (the first two seconds): singers usually begin in the
    // key they mean and drift from there. A steady singer is never moved by this.
    let ws = 0, wm = 0;
    res.forEach((v, i) => { if (mid[i] - mid[0] < 2) { wm += v * dur[i]; ws += dur[i]; } });
    const k = ws ? Math.round(wm / ws) : 0;
    return res.map((v) => v - k);
  };

  /* Full analysis: samples (mono Float32 at any rate) -> notes + pitch line */
  SC.analyze = async function (samples, sr, opts, onProgress) {
    opts = opts || {};
    if(!Number.isFinite(sr) || sr<8000 || sr>96000 || samples.length>60000000 || samples.length/sr>1800) throw new Error('Recording exceeds the supported analysis length');
    if(opts.shouldCancel && opts.shouldCancel()) throw new Error('Analysis cancelled');
    const x = SC.resample(samples, sr, SC.ANALYSIS_RATE);
    const sens = opts.sensitivity == null ? 0.5 : opts.sensitivity; // 0..1
    const meas = await SC.measure(x, SC.ANALYSIS_RATE, { voicing: 0.18 + sens * 0.24, gate: 0.11 - sens * 0.08, shouldCancel:opts.shouldCancel }, onProgress);
    const seg = SC.segment(meas, {});
    let id = 1;
    seg.notes.forEach((nt) => { nt.id = 'n' + (id++) + '_' + Math.random().toString(36).slice(2, 7); nt.span = [nt.start, nt.end]; });
    const line = [];
    for (let i = 0; i < meas.m.length; i++) line.push(isNaN(meas.m[i]) ? null : Math.round(meas.m[i] * 100) / 100);
    return {
      notes: seg.notes, tuningCents: seg.tuningCents, driftCents: seg.driftCents,
      line: { t0: meas.t.length ? +meas.t[0].toFixed(4) : 0, hop: meas.hop, m: line },
      duration: samples.length / sr,
      // A steady background tone that was ignored (e.g. 60 Hz mains hum), for the person: { hz, mains }.
      background: meas.background && meas.background.frames ? { hz: meas.background.hz, mains: meas.background.mains } : null,
    };
  };

  /* The stretch of time a corrected note protects: where the person put it now,
     plus where it was first detected (so trimming a note clears the trimmed part). */
  SC.protectedSpan = function (n) {
    const s = SC.validSpan(n.span) ? n.span : [n.start, n.end];
    return [+Math.min(n.start, s[0]).toFixed(3), +Math.max(n.end, s[1]).toFixed(3)];
  };

  SC.validSpan = function (s) {
    return Array.isArray(s) && s.length === 2 && Number.isFinite(s[0]) && Number.isFinite(s[1]) && s[1] >= s[0];
  };

  /* Notes saved before version 0.2.0 have no record of where they were first detected.
     This gives each one a protected span, once, before any further editing:
     - a note the person never corrected: exactly where it is now;
     - a corrected note: widened across the silent gap on each side, up to the
       neighbouring note (at most 2 seconds each way), because version 0.1.0 did not
       record how long a trimmed note originally was. Detect again then cannot refill
       the part that was trimmed away.
     Notes that already have a span are left untouched. Returns how many were given one. */
  SC.ensureSpans = function (notes) {
    if (!Array.isArray(notes)) return 0;
    const sorted = notes.slice().sort((a, b) => a.start - b.start);
    let given = 0;
    sorted.forEach((n, i) => {
      if (SC.validSpan(n.span)) return;
      let a = n.start, b = n.end;
      if (n.edited) {
        const prev = sorted[i - 1], next = sorted[i + 1];
        a = Math.max(prev ? Math.min(prev.end, n.start) : 0, n.start - 2);
        b = Math.min(next ? Math.max(next.start, n.end) : n.end + 2, n.end + 2);
      }
      n.span = [+a.toFixed(3), +b.toFixed(3)];
      given++;
    });
    return given;
  };

  /* Re-analysis: every checked note is kept exactly as the person left it.
     Fresh notes are cut away from the time protected by checked notes and from
     places where the person deleted a note ("cleared"), so deletions never return
     and fresh notes never overlap corrections. Leftover slivers are dropped. */
  SC.mergeKeepingEdits = function (fresh, old, cleared, minLen) {
    minLen = minLen || 0.06;
    const kept = old.filter((n) => n.edited);
    const blocks = kept.map(SC.protectedSpan)
      .concat((cleared || []).filter((c) => Array.isArray(c) && c.length === 2).map((c) => [c[0], c[1]]))
      .sort((a, b) => a[0] - b[0]);
    const out = kept.slice();
    for (const f of fresh) {
      let pieces = [[f.start, f.end]];
      for (const [a, b] of blocks) {
        const next = [];
        for (const [s, e] of pieces) {
          if (b <= s || a >= e) { next.push([s, e]); continue; }
          if (a > s) next.push([s, a]);
          if (b < e) next.push([b, e]);
        }
        pieces = next;
      }
      pieces.filter(([s, e]) => e - s >= minLen).forEach(([s, e], k) => {
        const st = Math.ceil(s * 1000 - 1e-6) / 1000, en = Math.floor(e * 1000 + 1e-6) / 1000; // round inward, never into a correction
        out.push(Object.assign({}, f, { id: k ? f.id + '_' + k : f.id, start: st, end: en, span: [st, en] }));
      });
    }
    return out.sort((a, b) => a.start - b.start);
  };

  /* SHA-256 for content identity; CRC32 below is only an accidental-corruption check. */
  const SHA_K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ]);
  SC.sha256 = function (bytes) {
    const h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    const w = new Uint32Array(64), block = new Uint8Array(64), view = new DataView(block.buffer);
    const rotr = (x,n) => (x >>> n) | (x << (32-n));
    const total = Math.ceil((bytes.length + 9) / 64) * 64;
    for (let off = 0; off < total; off += 64) {
      block.fill(0); block.set(bytes.subarray(off, Math.min(off + 64, bytes.length)));
      if (off <= bytes.length && bytes.length < off + 64) block[bytes.length - off] = 0x80;
      if (off === total - 64) { view.setUint32(56, Math.floor(bytes.length / 0x20000000)); view.setUint32(60, (bytes.length * 8) >>> 0); }
      for (let i=0;i<16;i++) w[i]=view.getUint32(i*4);
      for (let i=16;i<64;i++) {
        const x=w[i-15], y=w[i-2];
        w[i]=(w[i-16]+(rotr(x,7)^rotr(x,18)^(x>>>3))+w[i-7]+(rotr(y,17)^rotr(y,19)^(y>>>10)))>>>0;
      }
      let [a,b,c,d,e,f,g,hh]=h;
      for (let i=0;i<64;i++) {
        const t1=(hh+(rotr(e,6)^rotr(e,11)^rotr(e,25))+((e&f)^(~e&g))+SHA_K[i]+w[i])>>>0;
        const t2=((rotr(a,2)^rotr(a,13)^rotr(a,22))+((a&b)^(a&c)^(b&c)))>>>0;
        hh=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
      }
      [a,b,c,d,e,f,g,hh].forEach((v,i)=>{h[i]=(h[i]+v)>>>0;});
    }
    return Array.from(h, x=>x.toString(16).padStart(8,'0')).join('');
  };
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  SC.crc32 = function (bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  /* ---------- guitar ---------- */
  SC.positions = function (midi, tuning, maxFret) {
    const c = [];
    tuning.forEach((open, s) => { const f = midi - open; if (f >= 0 && f <= maxFret) c.push({ s, f }); });
    return c;
  };

  /* Which notes the tab cannot show at an octave setting, and why. The tab reaches sounding pitches
     from the open low string to the last fret of the high string (E2 to G5 in standard tuning with
     15 frets), and one octave setting applies to the whole melody. So at setting k it shows sung
     notes from low - 12k to high - 12k; detection reads whistles up to about G#7, one semitone
     above the highest note any setting (two octaves down) can place. Returns the indexes of the
     notes out of range, that sung range, the other settings that would place all of them, the
     settings that would leave fewer notes out in total (best first, as { k, out }), and the
     out-of-range notes more than an octave from every note that does fit (likely not sung:
     a cough, a breath, a noise). Nothing is changed: the notes keep their pitch; the setting
     stays the user's choice. */
  SC.tabRange = function (midis, k, tuning, maxFret) {
    tuning = tuning || SC.STANDARD_TUNING; maxFret = maxFret == null ? SC.MAX_FRET : maxFret;
    const lo = Math.min.apply(null, tuning), hi = Math.max.apply(null, tuning) + maxFret;
    const fits = (m, sh) => m + 12 * sh >= lo && m + 12 * sh <= hi;
    const out = [];
    midis.forEach((m, i) => { if (!fits(m, k)) out.push(i); });
    const outAt = (sh) => midis.filter((m) => !fits(m, sh)).length;
    const better = out.length ? [0, 1, -1, 2, -2].filter((sh) => sh !== k).map((sh) => ({ k: sh, out: outAt(sh) }))
      .filter((o) => o.out < out.length).sort((a, b) => a.out - b.out || Math.abs(a.k) - Math.abs(b.k)) : [];
    const placed = midis.filter((m) => fits(m, k));
    const stray = placed.length ? out.filter((i) => placed.every((m) => Math.abs(m - midis[i]) > 12)) : [];
    return { out, low: lo - 12 * k, high: hi - 12 * k, others: out.length ? [0, 1, -1, 2, -2].filter((sh) => sh !== k && out.every((i) => fits(midis[i], sh))) : [], better, stray };
  };
  SC.chooseOctaveShift = function (midis, tuning, maxFret) {
    tuning = tuning || SC.STANDARD_TUNING; maxFret = maxFret == null ? SC.MAX_FRET : maxFret;
    if (!midis.length) return 0;
    let best = 0, bestScore = -Infinity;
    for (const k of [0, 1, -1, 2, -2]) {
      let inRange = 0, fretSum = 0;
      for (const m of midis) {
        const ps = SC.positions(m + 12 * k, tuning, maxFret);
        if (ps.length) { inRange++; fretSum += Math.min.apply(null, ps.map((p) => p.f)); }
      }
      const score = inRange * 10 - (inRange ? (fretSum / inRange) * 0.3 : 0) - Math.abs(k);
      if (score > bestScore) { bestScore = score; best = k; }
    }
    return best;
  };

  /* Chooses a playable string/fret for each note, keeping hand movement small. */
  SC.fingerTab = function (midis, tuning, maxFret) {
    tuning = tuning || SC.STANDARD_TUNING; maxFret = maxFret == null ? SC.MAX_FRET : maxFret;
    const opts = midis.map((m) => SC.positions(m, tuning, maxFret));
    const res = new Array(midis.length).fill(null);
    const own = (p) => (p.f === 0 ? 0 : 0.12 * p.f);
    const move = (a, b) => {
      if (a.f === 0 || b.f === 0) return 0.4 + 0.05 * Math.abs(a.s - b.s);
      const d = Math.abs(a.f - b.f);
      return (d <= 3 ? d * 0.5 : 1.5 + (d - 3) * 1.2) + 0.15 * Math.abs(a.s - b.s);
    };
    let i = 0;
    while (i < midis.length) {
      if (!opts[i].length) { i++; continue; }
      let j = i;
      while (j + 1 < midis.length && opts[j + 1].length) j++;
      // Viterbi over notes i..j
      let cost = opts[i].map(own), back = [];
      for (let k = i + 1; k <= j; k++) {
        const nc = [], bk = [];
        for (const b of opts[k]) {
          let mn = Infinity, arg = 0;
          opts[k - 1].forEach((a, ai) => { const c = cost[ai] + move(a, b); if (c < mn) { mn = c; arg = ai; } });
          nc.push(mn + own(b)); bk.push(arg);
        }
        cost = nc; back.push(bk);
      }
      let idx = cost.indexOf(Math.min.apply(null, cost));
      for (let k = j; k >= i; k--) {
        res[k] = opts[k][idx];
        if (k > i) idx = back[k - i - 1][idx];
      }
      i = j + 1;
    }
    return res;
  };

  SC.textTab = function (notes, frets, octaveShift) {
    const rows = ['e', 'B', 'G', 'D', 'A', 'E'].map((l) => l + '|');
    let names = '  ';
    notes.forEach((nt, i) => {
      const p = frets[i];
      const w = Math.max(3, SC.midiName(nt.midi).length + 1);
      names += SC.midiName(nt.midi).padEnd(w, ' ');
      for (let r = 0; r < 6; r++) {
        const s = 5 - r;
        const cell = !p ? (r === 0 ? '?' : '-') : (p.s === s ? String(p.f) : '-');
        rows[r] += cell.padEnd(w, '-');
      }
    });
    const shiftNote = octaveShift ? `(Guitar plays ${Math.abs(octaveShift)} octave${Math.abs(octaveShift) > 1 ? 's' : ''} ${octaveShift > 0 ? 'higher' : 'lower'} than sung.)\n` : '';
    return 'Standard tuning (E A D G B E)\n' + shiftNote + '\nSung notes:\n' + names.trimEnd() + '\n\n' + rows.map((r) => r + '|').join('\n') + '\n';
  };

  /* ---------- files ---------- */
  SC.encodeWav = function (int16, sr) {
    const buf = new ArrayBuffer(44 + int16.length * 2);
    const v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + int16.length * 2, true); w(8, 'WAVE');
    w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, int16.length * 2, true);
    new Int16Array(buf, 44).set(int16);
    return buf;
  };
  SC.floatToInt16 = function (f) {
    const o = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); o[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
    return o;
  };

  SC.midiFile = function (notes, octaveShift) {
    const tps = 960; // 120 bpm, 480 ticks per quarter -> 960 ticks per second
    const ev = [];
    const sorted = notes.slice().sort((a, b) => a.start - b.start);
    sorted.forEach((nt, k) => {
      const p = Math.max(0, Math.min(127, nt.midi + 12 * (octaveShift || 0)));
      const on = Math.round(nt.start * tps);
      let off = Math.max(on + 1, Math.round(nt.end * tps));
      // The same pitch again before this one ends (possible in an imported file): end this one first,
      // or the player would cut the next one short and leave a note-off with nothing to end.
      for (let j = k + 1; j < sorted.length; j++) {
        const q = sorted[j], pq = Math.max(0, Math.min(127, q.midi + 12 * (octaveShift || 0)));
        const qOn = Math.round(q.start * tps);
        if (qOn >= off) break;
        if (pq === p) { off = Math.max(on + 1, qOn); break; }
      }
      ev.push({ t: on, o: 1, b: [0x90, p, 90] });
      ev.push({ t: off, o: 0, b: [0x80, p, 0] });
    });
    ev.sort((a, b) => a.t - b.t || a.o - b.o);
    const vlq = (n) => { const out = [n & 0x7f]; while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80); return out; };
    const name = Array.from('Song Catcher melody').map((c) => c.charCodeAt(0));
    let data = [0, 0xff, 0x03, name.length].concat(name);
    data = data.concat([0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0xc0, 25]);
    let last = 0;
    for (const e of ev) { data = data.concat(vlq(e.t - last), e.b); last = e.t; }
    data = data.concat([0, 0xff, 0x2f, 0]);
    const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0];
    const len = data.length;
    const trk = [0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255];
    return new Uint8Array(head.concat(trk, data));
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = SC;
  else root.SC = SC;
})(typeof window !== 'undefined' ? window : this);
