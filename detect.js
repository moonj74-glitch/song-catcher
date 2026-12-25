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
  // One fret range for everything on the guitar side: choosing fingerings, deciding what is out of
  // reach, and drawing the fretboard (app.js). 24 frets is a full electric neck; most acoustic guitars
  // have about 20, and frets past the 14th are hard to reach without a cutaway. So positions above
  // COMFORT_FRET are used only when nothing lower fits: a melody that fits within 15 frets is fingered
  // and given the same automatic octave as before v0.6.4, when the tab stopped at the 15th fret.
  SC.MAX_FRET = 24;
  SC.COMFORT_FRET = 15;

  SC.midiName = function (m) {
    if (m == null || !isFinite(m)) return '?';
    const r = Math.round(m);
    return NAMES[((r % 12) + 12) % 12] + (Math.floor(r / 12) - 1);
  };
  SC.pitchClass = function (m) { return NAMES[((Math.round(m) % 12) + 12) % 12]; };
  const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  SC.pitchClassFlat = function (m) { return FLATS[((Math.round(m) % 12) + 12) % 12]; };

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

  /* Centre focus: the first step toward splitting a full song's voice from its accompaniment. A lead voice is usually
     mixed to the centre (the same in both channels); wide guitars, keys and reverb are not. Each 2048-sample piece is
     taken apart by frequency and only what both channels share in phase is kept, from the mid (L+R)/2. Returns new
     audio; the channels passed in are never changed. shortcut: centre-panned accompaniment (bass, kick) stays in, and
     a mono file gives back the mix itself; upgrade to a trained separator if Jason's real songs need it. */
  // Async, like SC.analyze: it pauses whenever 40 ms of work have passed so the page stays usable (a 10-minute song is ~14,000 pieces),
  // reports progress (0-1) and stops when opts.shouldCancel() says so.
  SC.centreFocus = async function (L, R, opts) {
    opts = opts || {};
    const sr = opts.sr || 22050, N = sr > 32000 ? 4096 : 2048, H = N / 2, n = L.length, out = new Float32Array(n); // ~90 ms pieces at any rate: shorter ones blur low notes together
    const w = new Float64Array(N); for (let i = 0; i < N; i++) w[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); // sqrt-Hann in and out: sums to 1 at 50% overlap
    const zr = new Float64Array(N), zi = new Float64Array(N), yr = new Float64Array(N), yi = new Float64Array(N);
    // opts.voiceBand: only the voice's frequencies can be taken as centre; below about 90-180 Hz (bass, kick) and above
    // about 8-11 kHz (cymbals) everything stays in the rest, so a split's instrumental keeps them
    const ramp = (f, a, b) => f <= a ? 0 : f >= b ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * (f - a) / (b - a));
    const band = new Float64Array(H + 1); for (let b = 0; b <= H; b++) { const f = b * sr / N; band[b] = opts.voiceBand ? ramp(f, 90, 180) * (1 - ramp(f, 8000, 11000)) : 1; }
    const pieces = Math.ceil((n + H) / H); let lastPause = performance.now();
    for (let s = -H, p = 0; s < n; s += H, p++) {
      if (performance.now() - lastPause > 40) { if (opts.shouldCancel && opts.shouldCancel()) throw new Error('Analysis cancelled'); if (opts.onProgress) opts.onProgress(p / pieces); await tick(); lastPause = performance.now(); }
      // both channels in one transform: left as the real part, right as the imaginary part
      for (let i = 0; i < N; i++) { const k = s + i, ok = k >= 0 && k < n; zr[i] = ok ? L[k] * w[i] : 0; zi[i] = ok ? R[k] * w[i] : 0; }
      fft(zr, zi, false);
      for (let b = 0; b <= H; b++) {
        const j = (N - b) % N, lr = (zr[b] + zr[j]) / 2, li = (zi[b] - zi[j]) / 2, rr = (zi[b] + zi[j]) / 2, ri = (zr[j] - zr[b]) / 2;
        const pl = lr * lr + li * li, pr = rr * rr + ri * ri, c = pl + pr > 1e-20 ? Math.max(0, 2 * (lr * rr + li * ri) / (pl + pr)) : 0;
        const m = 0.5 * band[b] * (c * c) * (c * c); // 1 when both channels agree, 0 when one side only or opposite (to the 4th power), times the mid's 1/2
        yr[b] = m * (lr + rr); yi[b] = m * (li + ri);
        if (j !== b) { yr[j] = yr[b]; yi[j] = -yi[b]; } // a real signal's spectrum is mirrored
      }
      fft(yr, yi, true);
      for (let i = 0; i < N; i++) { const k = s + i; if (k >= 0 && k < n) out[k] += yr[i] * w[i]; }
    }
    return out;
  };
  /* The isolated vocal and its instrumental: what centre focus keeps, and the rest of the mid (L+R)/2, so the two add up
     to the mono mix exactly. Prototype, not a trained separator. Vocal reduction keeps the low end (bass, kick) and the
     top (cymbals) in the instrumental (voiceBand); a snare or anything else centred in the voice's range goes with the vocal. */
  // opts.part 'vocal' or 'instrumental' makes only that one (the instrumental in the vocal's own buffer): a
  // 10-minute 48 kHz song is about 115 MB a buffer, and a phone may close a page that holds too many
  SC.splitCentre = async function (L, R, sr, opts) {
    opts = opts || {};
    const vocal = await SC.centreFocus(L, R, Object.assign({}, opts, { sr, voiceBand: true }));
    if (opts.part === 'vocal') return { vocal };
    const instrumental = opts.part === 'instrumental' ? vocal : new Float32Array(L.length);
    for (let i = 0; i < L.length; i++) instrumental[i] = (L[i] + R[i]) / 2 - vocal[i];
    return opts.part === 'instrumental' ? { instrumental } : { vocal, instrumental };
  };

  /* Chords heard in the audio itself (for a full song, its instrumental), with start and end times: about 0.19 s
     pieces become 12 note-class strengths, each piece is compared with the 24 major and minor triads, and a path
     that changes chord only when the sound clearly does (cost `change`) picks one chord per piece; quiet pieces are
     'N' (no chord). shortcut: triads only (sevenths and slash chords read as their triad), times snap to ~0.09 s;
     upgrade with a beat grid and richer chords once real songs show what is missed. */
  const CHORD_ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  SC.chordTrack = async function (x, sr, opts) { // async like centreFocus: pauses every 40 ms of work, progress, cancel
    opts = opts || {};
    const N = sr > 32000 ? 8192 : 4096, H = N / 2, change = opts.change || 0.35, minDur = opts.minDur || 0.4, pieces = Math.max(1, Math.floor((x.length - N) / H) + 1);
    const w = new Float64Array(N); for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    const pcOf = new Int8Array(N / 2).fill(-1);
    for (let b = 1; b < N / 2; b++) { const f = b * sr / N; if (f >= 60 && f <= 2000) pcOf[b] = ((Math.round(12 * Math.log2(f / 440) + 69) % 12) + 12) % 12; }
    const names = [], tpl = [];
    for (let r = 0; r < 12; r++) for (const [q, third] of [['', 4], ['m', 3]]) { names.push(CHORD_ROOTS[r] + q); const t = new Float64Array(12); t[r] = t[(r + third) % 12] = t[(r + 7) % 12] = 1 / Math.sqrt(3); tpl.push(t); }
    const re = new Float64Array(N), im = new Float64Array(N), frames = [];
    let loud = 0, lastPause = performance.now();
    for (let s = 0, p = 0; s + N <= Math.max(N, x.length); s += H, p++) {
      if (performance.now() - lastPause > 40) { if (opts.shouldCancel && opts.shouldCancel()) throw new Error('Analysis cancelled'); if (opts.onProgress) opts.onProgress(p / pieces); await tick(); lastPause = performance.now(); }
      for (let i = 0; i < N; i++) { re[i] = (x[s + i] || 0) * w[i]; im[i] = 0; }
      fft(re, im, false);
      const c = new Float64Array(12); let e = 0;
      for (let b = 1; b < N / 2; b++) if (pcOf[b] >= 0) { const q = re[b] * re[b] + im[b] * im[b]; c[pcOf[b]] += Math.sqrt(q); e += q; }
      frames.push({ c, e }); loud = Math.max(loud, e);
    }
    // score of each chord in each piece (cosine with the triad), and N for quiet pieces
    const S = names.length + 1, score = frames.map(({ c, e }) => {
      const n = Math.hypot(...c), out = new Float64Array(S);
      for (let k = 0; k < names.length; k++) { let d = 0; for (let p = 0; p < 12; p++) d += c[p] * tpl[k][p]; out[k] = n ? d / n : 0; }
      out[S - 1] = e <= loud * 1e-3 ? 1 : 0;
      return out;
    });
    const back = [], cost = new Float64Array(S); let prev = new Float64Array(S);
    score.forEach((sc, t) => {
      const best = prev.indexOf(Math.min(...prev)), from = new Int16Array(S);
      for (let k = 0; k < S; k++) { const stay = prev[k], hop = prev[best] + change; from[k] = t && hop < stay ? best : k; cost[k] = Math.min(stay, t ? hop : stay) + 1 - sc[k]; }
      back.push(from); prev = Float64Array.from(cost);
    });
    const path = new Array(score.length); let k = prev.indexOf(Math.min(...prev));
    for (let t = score.length - 1; t >= 0; t--) { path[t] = k; k = back[t][k]; }
    const at = (t) => Math.min(x.length / sr, (t * H + (N - H) / 2) / sr), segs = []; // halfway between piece centres
    path.forEach((p, t) => { const chord = p === S - 1 ? 'N' : names[p]; if (segs.length && segs[segs.length - 1].chord === chord) segs[segs.length - 1].end = at(t + 1); else segs.push({ start: t ? at(t) : 0, end: at(t + 1), chord }); });
    if (segs.length) segs[segs.length - 1].end = x.length / sr;
    // a piece shorter than minDur joins its longer neighbour (passing notes, a strum's attack)
    for (let i = 0; i < segs.length && segs.length > 1;) {
      if (segs[i].end - segs[i].start >= minDur) { i++; continue; }
      const L = segs[i - 1], R = segs[i + 1], into = !L ? R : !R ? L : (L.end - L.start >= R.end - R.start ? L : R);
      if (into === L) L.end = segs[i].end; else R.start = segs[i].start;
      segs.splice(i, 1);
      if (i > 0 && i < segs.length && segs[i - 1].chord === segs[i].chord) { segs[i - 1].end = segs[i].end; segs.splice(i, 1); }
      i = Math.max(0, i - 1);
    }
    return segs;
  };

  function fft(re, im, inverse) { // in place, length a power of two
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) {
      const a = (inverse ? 2 : -2) * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const p = i + k, q = p + len / 2, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
          re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }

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

  /* ---------- the whole range of the voice (SONG WRITERv11) ----------
     The main reading (YIN at 22,050 Hz, a 46 ms window, 60-3400 Hz) is right for most singing, but measured at the
     ends it lost notes: nothing below about 62 Hz (its lowest period), octave-down readings and nothing at all for
     high notes (at 22,050 Hz a 3 kHz period is only 7 samples, too coarse to dip below YIN's threshold), and quiet
     low or high notes (a phone microphone weakens the lowest notes) fell under the loudness gate. So two more readings
     are taken where they are needed, from the same moment:
       - a low reading on a copy filtered and slowed to about 5.5 kHz, with a window of about 104 ms (two periods of
         the lowest note), for 28-160 Hz;
       - a high reading on the original 44.1 / 48 kHz sound, with a window of about 11.6 ms, for 550-4600 Hz.
     A band's reading replaces the main one only when it is clearly more certain (see voiceChoice), so a low note is
     not turned into its harmonic and a high note is not read an octave low. */
  SC.VOICE_RANGE = Object.freeze({ low: 28, high: 4600 });
  // (the low reading searches periods up to 400 Hz but keeps only 28-160 Hz: searching no higher than it keeps, it read
  //  a note just above its top, such as a fading E3, at a multiple of its period, several octaves low)
  const LOW_BAND = { min: 28, max: 160, search: 400, win: 0.104 }, HIGH_BAND = { min: 550, max: 4600, win: 0.0116 }, CLEAR = 0.15;
  // a low-pass (Blackman-windowed sinc) then every q-th sample: a slow copy without folding high sounds into it
  SC.decimate = function (x, q) {
    const taps = 8 * q + 1, h = new Float32Array(taps), fc = 0.45 / q, mid = (taps - 1) / 2;
    let sum = 0;
    for (let k = 0; k < taps; k++) { const u = k - mid, w = 0.42 - 0.5 * Math.cos(2 * Math.PI * k / (taps - 1)) + 0.08 * Math.cos(4 * Math.PI * k / (taps - 1)); h[k] = w * (u === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * u) / (Math.PI * u)); sum += h[k]; }
    for (let k = 0; k < taps; k++) h[k] /= sum;
    const n = Math.floor(x.length / q), out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const c = i * q; let acc = 0;
      for (let k = 0; k < taps; k++) { const j = c + k - mid; if (j >= 0 && j < x.length) { const v = x[j]; if (v === v) acc += h[k] * v; } }
      out[i] = acc;
    }
    return out;
  };
  // The bands for one recording (or one live moment): the main reading's signal and rate, and the low and high
  // copies. hi: the original sound and its rate (optional; without it the high band reads the main signal).
  SC.voiceBands = function (x, sr, hi) {
    const q = Math.max(1, Math.round(sr / 5512.5)), xl = SC.decimate(x, q), srl = sr / q;
    let xh = hi && hi.x ? hi.x : x, srh = hi && hi.sr ? hi.sr : sr;
    return {
      main: { x, sr },
      low: { x: xl, sr: srl, N: Math.round(LOW_BAND.win * srl), tauMin: Math.floor(srl / LOW_BAND.search), tauMax: Math.ceil(srl / LOW_BAND.min) },
      high: { x: xh, sr: srh, N: Math.max(64, Math.round(HIGH_BAND.win * srh)), tauMin: Math.max(2, Math.floor(srh / HIGH_BAND.max)), tauMax: Math.ceil(srh / HIGH_BAND.min) },
    };
  };
  // one band's reading centred on time tc (seconds): { f, ap } or null when its window does not fit
  function bandRead(b, tc, d) {
    const off = Math.round(tc * b.sr - b.N / 2);
    if (off < 0 || off + b.N > b.x.length || b.tauMax >= b.N - 8) return null;
    for (let j = off; j < off + b.N; j++) if (b.x[j] !== b.x[j]) return null; // (a damaged sample: no reading here)
    const r = yinFrame(b.x, off, b.N, b.tauMin, b.tauMax, d, CLEAR);
    return r.tau > 0 ? { f: b.sr / r.tau, ap: r.ap } : null;
  }
  /* The choice for one moment. main: the main reading { f, ap } (f NaN when it found no pitch), voicing: how clear a
     reading must be (as the "More notes" slider sets it), quiet: true when the moment is below the loudness gate
     (then only a clearly pitched low or high note counts, never the middle of the range, which the gate has always
     ruled). Returns { f, ap } or null. */
  function voiceChoice(bands, tc, main, voicing, quiet, dl, dh) {
    let f = main && main.f > 0 ? main.f : NaN, ap = main ? main.ap : 1;
    if (!(ap < voicing)) f = NaN;
    if (quiet && !(ap < CLEAR)) f = NaN;
    // high: a finer reading, taken when the main one is high or found nothing
    if (bands.high && (isNaN(f) || f >= HIGH_BAND.min)) {
      const h = bandRead(bands.high, tc, dh);
      // (above 1500 Hz the main reading cannot resolve the period and may settle on twice or three times it, which
      //  fits almost perfectly: a clear high reading at a whole multiple of it is then the note)
      const k = h && f > 0 ? h.f / f : 0, multiple = k > 1.5 && Math.abs(k - Math.round(k)) < 0.03 * Math.round(k) && Math.round(k) <= 4 && h.f >= 1500;
      // (a clear main reading below 2 kHz is already exact to a few cents and is kept: the high reading's short window
      //  follows a slow, wide vibrato so closely that the swings would look like new notes)
      const refine = isNaN(f) || ap >= CLEAR || f >= 2000;
      if (h && h.ap < CLEAR && h.f >= HIGH_BAND.min && h.f <= HIGH_BAND.max && (isNaN(f) || (refine && (h.ap <= ap + 0.05 || Math.abs(12 * Math.log2(h.f / f)) < 1)) || (multiple && h.ap <= ap + 0.15))) { f = h.f; ap = h.ap; }
    }
    // low: below the main reading's reach, or where the main reading is low and unsure (an octave too high?)
    // (a main reading near its 60 Hz floor has met the edge of its window, so it is checked too)
    let low = false;
    if (bands.low && (isNaN(f) || (f < LOW_BAND.max && ap >= CLEAR) || f < 63.5)) {
      const l = bandRead(bands.low, tc, dl);
      if (l && l.ap < CLEAR && l.f >= LOW_BAND.min && l.f <= LOW_BAND.max && (isNaN(f) || l.f < f * 0.75 || Math.abs(12 * Math.log2(l.f / f)) < 1)) { f = l.f; ap = l.ap; low = true; }
    }
    if (isNaN(f)) return null;
    if (quiet && !(ap < CLEAR && (f < 110 || f > 1000))) return null;
    return { f, ap, low };
  }

  /* Measure pitch over the whole recording.
     Returns per-frame arrays: time, midi (NaN when unvoiced), rms, aperiodicity.
     opts.hi: { x, sr } the original sound, for the high band (SC.analyze passes it). */
  SC.measure = async function (x, sr, opts, onProgress) {
    opts = opts || {};
    const N = opts.frame || 1024;
    const hop = opts.hop || 256;
    const minF = opts.minF || 60, maxF = opts.maxF || 3400; // the main reading; the bands reach further (above)
    const tauMin = Math.max(2, Math.floor(sr / maxF));
    const tauMax = Math.min(N - 64, Math.ceil(sr / minF));
    const nFrames = Math.max(0, Math.floor((x.length - N) / hop) + 1);
    const t = new Float32Array(nFrames), m = new Float32Array(nFrames).fill(NaN);
    const rms = new Float32Array(nFrames), ap = new Float32Array(nFrames).fill(1);
    // loudness over just the hop at the frame's centre (about 12 ms): a short silent break between two notes on the
    // same pitch ("da da") is narrower than a whole frame, whose loudness hardly dips across it
    const fine = new Float32Array(nFrames);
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
      const c0 = off + ((N - hop) >> 1);
      let f2 = 0;
      for (let j = c0; j < c0 + hop; j++) { const v = x[j] - mu; f2 += v * v; }
      fine[i] = Math.sqrt(f2 / hop);
      t[i] = (off + N / 2) / sr;
    }
    const sorted = Array.from(rms).sort((a, b) => a - b);
    const ref = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0;
    const gate = Math.max(0.0015, ref * (opts.gate || 0.07));
    // Below the gate, a clearly pitched low or high note still counts when it stands well above the recording's own
    // background (four times its quietest tenth), so steady hum or hiss is never taken for singing.
    const floor = sorted.length ? sorted[Math.floor(sorted.length * 0.1)] : 0, quietGate = Math.max(0.0015, 4 * floor);
    // the recording's background: its quietest twentieth (a phrase sung without breaks may be silent for under a tenth)
    const background20 = sorted.length ? sorted[Math.floor(sorted.length * 0.05)] : 0;
    const bands = opts.bands === false ? null : SC.voiceBands(x, sr, opts.hi);
    const d = new Float32Array(tauMax + 1), dl = bands ? new Float32Array(bands.low.tauMax + 2) : null, dh = bands ? new Float32Array(bands.high.tauMax + 2) : null;
    const voicing = opts.voicing || 0.3;
    // Steady background hum (mains, 50 or 60 Hz, and the like) is pitched too, and now within reach. When most of the
    // recording's quietest fifth, well below its singing, holds one steady low pitch, that pitch is background:
    // moments at it count only when they are much louder than that background.
    let humMidi = NaN, humRms = 0;
    if (bands && nFrames >= 40) {
      const order = Array.from(rms.keys()).sort((a, b) => rms[a] - rms[b]).slice(0, Math.floor(nFrames * 0.2));
      const pick = []; for (let k = 0; k < 40; k++) pick.push(order[Math.floor(k * order.length / 40)]);
      const bg = median(pick.map((i) => rms[i])), hs = [];
      if (bg >= 0.0015 && bg <= 0.25 * ref) {
        for (const i of pick) { const l = bandRead(bands.low, t[i], dl); if (l && l.ap < CLEAR && l.f <= 130) hs.push(69 + 12 * Math.log2(l.f / 440)); }
        const med = median(hs);
        if (hs.length >= 24 && hs.filter((h) => Math.abs(h - med) < 0.3).length >= 0.8 * hs.length) { humMidi = med; humRms = bg; }
      }
    }
    for (let i = 0; i < nFrames; i++) {
      if(opts.shouldCancel && opts.shouldCancel()) throw new Error('Analysis cancelled');
      const loud = rms[i] >= gate;
      if (loud || (bands && rms[i] >= quietGate)) {
        const r = yinFrame(x, i * hop, N, tauMin, tauMax, d, 0.15);
        const f0 = r.tau > 0 ? sr / r.tau : NaN, main = { f: f0 >= minF && f0 <= maxF ? f0 : NaN, ap: r.ap };
        if (!bands) { ap[i] = r.ap; if (loud && r.ap < voicing && main.f > 0) m[i] = 69 + 12 * Math.log2(main.f / 440); }
        else {
          const c = voiceChoice(bands, t[i], main, voicing, !loud, dl, dh);
          const cm = c ? 69 + 12 * Math.log2(c.f / 440) : NaN;
          // (SONG WRITERv15) A pitch that only the low reading found counts only when the moment stands clearly above
          // the recording's own background (three times its quietest twentieth, about 10 dB), when the recording has quiet and loud parts:
          // its long window can find a pitch in steady background noise after the singing (a false A2 after the
          // last note, in Vibe's review). A quiet bass note louder than its background is kept.
          const background = c && c.low && background20 <= 0.25 * ref && rms[i] < 3 * background20;
          // (the hum window is 3/4 of a semitone: where a note's end overlaps the hum, the reading is pulled off it)
          const hum = c && humMidi === humMidi && Math.abs(cm - humMidi) < 0.75 && rms[i] < 3 * humRms;
          ap[i] = c && !hum && !background ? c.ap : r.ap;
          if (c && !hum && !background) m[i] = cm;
        }
      }
      if (i % 150 === 149) { if (onProgress) onProgress(i / nFrames); await tick(); }
    }
    // A recording that never changes loudness (its quietest tenth at least 60 % of its loudest moments) and holds
    // only one perfectly steady low pitch (within a tenth of a semitone, below 130 Hz) is background hum, not a note:
    // a sung note starts, swells and wavers. (A hum-only 50 Hz recording gave a G1 in Vibe's review.)
    if (bands && nFrames >= 40 && floor >= 0.6 * ref) {
      const v = []; for (let i = 0; i < nFrames; i++) if (m[i] === m[i]) v.push(m[i]);
      const md = median(v);
      if (v.length >= 0.8 * nFrames && md < 69 + 12 * Math.log2(130 / 440) && v.every((x) => Math.abs(x - md) < 0.1)) m.fill(NaN);
    }
    return { t, m, rms, ap, fine, hop: hop / sr, frameLen: N / sr, gate };
  };

  /* The live pitch line while recording: the same three readings as the analysis, on the last moment of sound
     (tail: the newest samples at the microphone's rate sr; at least about 120 ms). Returns { midi, ap } or null. */
  // The live line shows every reading as it comes, with no note-making after it to smooth a doubtful one away, so a
  // reading must be as clear as the old live line asked (0.15, CLEAR), not the analysis's 0.3: in the short gaps
  // between notes a steady buzz otherwise flashed up as a low note.
  // opts.background / opts.loud: the recording's quiet and loud levels so far (the app keeps them while recording);
  // with them, a pitch only the low reading found must stand three times above the background, as in the analysis.
  // The result also gives the moment's loudness (rms), for the app to keep those levels.
  SC.livePitch = function (tail, sr, opts) {
    opts = opts || {};
    let s = 0; for (let i = 0; i < tail.length; i++) { const v = tail[i]; if (v === v) s += v * v; }
    const level = Math.sqrt(s / Math.max(1, tail.length));
    if (level < (opts.minRms || 0.004)) return null;
    const q = Math.max(1, Math.round(sr / SC.ANALYSIS_RATE)), x = q > 1 ? SC.decimate(tail, q) : tail, msr = sr / q;
    const bands = SC.voiceBands(x, msr, { x: tail, sr });
    const tc = Math.min(x.length / msr - LOW_BAND.win / 2 - 0.002, x.length / msr - 0.0233); // the newest moment every reading can see
    const N = 1024, off = Math.round(tc * msr - N / 2);
    if (off < 0 || off + N > x.length) return null;
    const tauMax = Math.min(N - 64, Math.ceil(msr / 60)), d = new Float32Array(tauMax + 1);
    const r = yinFrame(x, off, N, Math.max(2, Math.floor(msr / 3400)), tauMax, d, 0.15);
    const f0 = r.tau > 0 ? msr / r.tau : NaN;
    const c = voiceChoice(bands, tc, { f: f0 >= 60 && f0 <= 3400 ? f0 : NaN, ap: r.ap }, opts.voicing || CLEAR, false, new Float32Array(bands.low.tauMax + 2), new Float32Array(bands.high.tauMax + 2));
    // (judged on the stretch the low reading listened to: the last 104 ms, which in a gap between notes is background)
    if (c && c.low && opts.background > 0 && opts.loud > 0 && opts.background <= 0.25 * opts.loud && SC.tailLevel(tail, sr, LOW_BAND.win) < 3 * opts.background) return null;
    return c ? { midi: 69 + 12 * Math.log2(c.f / 440), ap: c.ap, rms: level } : null;
  };
  // The loudness of the newest part of a tail (the last 46 ms unless told), for keeping a recording's levels.
  SC.tailLevel = function (tail, sr, seconds) {
    const n = Math.min(tail.length, Math.round((seconds || 0.046) * sr)); let s = 0;
    for (let i = tail.length - n; i < tail.length; i++) { const v = tail[i]; if (v === v) s += v * v; }
    return Math.sqrt(s / Math.max(1, n));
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
    // A short break in the sound (well under a frame) at frame k, between frames lo and hi: the centre loudness falls
    // below a quarter of the loudest moments on both sides. Only for step 4 (repeated notes) and step 8. Only for notes
    // whose period fits in that short window (above about F2): a lower note's loudness over 12 ms rises and falls with
    // its own waveform, which would look like breaks.
    const fine = meas.fine, gapMinMidi = 1 + 69 + 12 * Math.log2(1 / hop / 440);
    const gapAt = (k, lo, hi) => {
      if (!fine || k <= lo || k >= hi || !(fine[k] <= fine[k - 1] && fine[k] <= fine[k + 1])) return false;
      let lowest = Infinity;
      for (let j = Math.max(lo, k - span); j <= Math.min(hi, k + span); j++) if (!isNaN(mf[j])) lowest = Math.min(lowest, mf[j]);
      if (!(lowest >= gapMinMidi)) return false;
      let mb = 0, ma = 0;
      for (let j = Math.max(lo, k - span); j < k - 1; j++) mb = Math.max(mb, fine[j]);
      for (let j = k + 2; j <= Math.min(hi, k + span); j++) ma = Math.max(ma, fine[j]);
      return Math.min(mb, ma) > 0 && fine[k] < 0.25 * Math.min(mb, ma);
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
    // 3b. Quick notes inside one sound: runs, turns and riffs. Step 3 judges moves over about one
    //     vibrato cycle, so notes of 80-100 ms sung without a break are averaged away. A quick note
    //     still holds its pitch flat for a moment; vibrato never does (it swings smoothly, so a
    //     5 Hz vibrato even 90 cents wide stays within 0.15 of a semitone for under 4 readings).
    //     So a stretch that holds within 0.15 of a semitone for 4 readings (about 46 ms), clearly
    //     voiced, at least 3/4 of a semitone from the note around it, is a note of its own.
    //     Brief jumps of exactly an octave are left alone here (the tracker's octave mistakes look
    //     the same), unless the "fast runs and ornaments" option is on: then they are kept, and
    //     shorter, slightly less steady steps (3 readings within a quarter semitone) count too.
    const orn = !!opts.ornaments, PL = orn ? 3 : 4, SPREAD = orn ? 0.25 : 0.15, CLEAR = orn ? 0.25 : 0.2;
    const isOctave = (d) => Math.abs(Math.abs(d) - 12) < 0.5 || Math.abs(Math.abs(d) - 24) < 0.5;
    // every stretch from a to b that holds its pitch (steady, clearly voiced, long enough), judged on
    // the readings themselves: the median filter flattens the tip of a vibrato swing and the start
    // of a scoop into short false plateaus
    const steadyStretches = (a, b, whole) => { // (whole: a b is a piece of its own, cut where the pitch moved, so no move inside it is needed)
      const out = [];
      for (let k = a; k <= b;) {
        if (isNaN(m[k]) || isNaN(mf[k])) { k++; continue; }
        let lo = m[k], hi = m[k], e = k, apSum = ap[k], c = 1;
        for (let j = k + 1; j <= b && !isNaN(m[j]) && !isNaN(mf[j]); j++) {
          const l2 = Math.min(lo, m[j]), h2 = Math.max(hi, m[j]);
          if (h2 - l2 > SPREAD) break;
          lo = l2; hi = h2; e = j; apSum += ap[j]; c++;
        }
        // and the pitch must arrive or leave faster than it moves inside: a slide passes through
        // every pitch at one speed, so it never holds one (no note for every semitone of a slide)
        const inside = Math.abs(m[e] - m[k]) / Math.max(1, e - k);
        // (a jump through a reading or two with no pitch is an abrupt move too, but only
        //  when the pitch comes back on the other side of the gap; the end of the sound is not)
        const voicedNear = (from, to) => { for (let j = Math.max(a, Math.min(from, to)); j <= Math.min(b, Math.max(from, to)); j++) if (!isNaN(m[j])) return true; return false; };
        const moveIn = k - 1 >= a && (isNaN(m[k - 1]) || isNaN(m[k - 2])) ? (voicedNear(k - 4, k - 1) ? 1 : 0) : k - 3 >= a && !isNaN(m[k - 3]) ? Math.abs(m[k] - m[k - 3]) / 3 : 0;
        const moveOut = e + 1 <= b && (isNaN(m[e + 1]) || isNaN(m[e + 2])) ? (voicedNear(e + 1, e + 4) ? 1 : 0) : e + 3 <= b && !isNaN(m[e + 3]) ? Math.abs(m[e + 3] - m[e]) / 3 : 0;
        const outside = Math.max(moveIn, moveOut);
        if (c >= PL && apSum / c <= CLEAR && (whole || (outside >= 0.1 && outside >= 3 * inside))) { out.push({ s: k, e, level: (lo + hi) / 2 }); k = e + 1; } else k++;
      }
      return out;
    };
    const withQuick = [];
    // the pitch where a neighbouring piece meets this one (its last or first few readings)
    const edgeLevel = (sg, last) => {
      if (!sg) return [];
      const v = [], all = []; for (let k = last ? sg.b : sg.a; last ? k >= sg.a : k <= sg.b; k += last ? -1 : 1) if (!isNaN(mf[k])) { if (v.length < 6) v.push(mf[k]); all.push(mf[k]); }
      return [median(v), median(all)]; // where it meets this piece, and its own pitch (vibrato may swing its edge away)
    };
    const nearAny = (x, levels) => levels.some((l) => Math.abs(x - l) < 1);
    for (let si = 0; si < segs.length; si++) {
      const sg = segs[si];
      const v = []; for (let k = sg.a; k <= sg.b; k++) if (!isNaN(mf[k])) v.push(mf[k]);
      const steady = v.length >= 2 * PL ? steadyStretches(sg.a, sg.b) : [];
      // the note's own level: the middle of its readings, leaving out the quick notes found (two
      // quick notes may share a piece, and then the middle falls on the move between them)
      // (judged on the middle 70 % of the piece, so a glide into or out of it does not pull the level)
      const ca = sg.a + Math.floor(0.15 * (sg.b - sg.a)), cb = sg.b - Math.floor(0.15 * (sg.b - sg.a));
      const core = (skip) => { const w = []; for (let k = ca; k <= cb; k++) if (!isNaN(mf[k]) && !(skip && skip(k))) w.push(mf[k]); return w; };
      let centre = median(core()), pls = [], restLen = Infinity;
      for (let round = 0; round < 3 && steady.length; round++) {
        pls = steady.filter((p) => { const d = p.level - centre; return Math.abs(d) >= 0.75 && Math.abs(d) <= 24.5 && (orn || !isOctave(d)); });
        const rest = core((k) => pls.some((p) => k >= p.s && k <= p.e)); restLen = rest.length;
        const c2 = rest.length >= PL ? median(rest) : centre;
        if (Math.abs(c2 - centre) < 0.05) break;
        centre = c2;
      }
      // Vibrato read through the tracker's 46 ms window can look flat at the tips of a wide swing,
      // even on both sides of the note at a slow 4-5 Hz. But vibrato keeps turning back and forth:
      // three or more turns in a row, each 45-160 ms after the last, swinging 0.5 to 1.9 semitones.
      // A run turns once (C D E D C turns only at E, and its neighbours are 4 semitones away). A
      // step that is one of such a chain of turns is a vibrato tip, not a note.
      const turns = []; // turning points of the readings (moves of at least 0.3 of a semitone)
      {
        let hiK = -1, loK = -1, dir = 0;
        for (let k = sg.a; k <= sg.b; k++) {
          if (isNaN(m[k])) continue;
          if (hiK < 0) { hiK = loK = k; continue; }
          if (m[k] > m[hiK]) hiK = k;
          if (m[k] < m[loK]) loK = k;
          if (dir <= 0 && m[k] >= m[loK] + 0.3) { if (dir < 0 || loK > sg.a + 1) turns.push(loK); dir = 1; hiK = k; }
          else if (dir >= 0 && m[k] <= m[hiK] - 0.3) { if (dir > 0 || hiK > sg.a + 1) turns.push(hiK); dir = -1; loK = k; }
        }
        // the last swing before the piece ends (cut off by the next note, so never confirmed)
        const lastK = dir > 0 ? hiK : dir < 0 ? loK : -1;
        if (lastK >= 0 && (!turns.length || lastK > turns[turns.length - 1])) turns.push(lastK);
      }
      const link = (x, y) => { const dt = Math.abs(t[y] - t[x]), dv = Math.abs(m[y] - m[x]); return dt >= 0.045 && dt <= 0.16 && dv >= 0.5 && dv <= (orn ? 1.75 : 2.2); }; // (with ornaments on, a whole-tone trill is not vibrato)
      const vib = new Set();
      // and, more simply: within 150 ms a vibrato tip swings to the other side of the note without
      // settling on the note in between
      const swing = Math.round(0.15 / hop), atCentre = steady.filter((p) => Math.abs(p.level - centre) < 0.35);
      for (const p of pls) {
        const d = p.level - centre;
        for (let j = Math.max(sg.a, p.s - swing); j <= Math.min(sg.b, p.e + swing) && !vib.has(p); j++) {
          if (isNaN(m[j]) || (m[j] - centre) * Math.sign(d) > -0.35 * Math.abs(d)) continue;
          const lo = Math.min(j, p.s), hi = Math.max(j, p.e);
          if (!atCentre.some((c) => c.s > lo && c.e < hi)) vib.add(p);
        }
      }
      for (const p of pls) {
        const i0 = turns.findIndex((k) => k >= p.s - 1 && k <= p.e + 1);
        if (i0 < 0) continue; // the pitch passes through this step (C D E): never vibrato
        let lo = i0, hi = i0;
        while (lo > 0 && link(turns[lo - 1], turns[lo])) lo--;
        while (hi < turns.length - 1 && link(turns[hi], turns[hi + 1])) hi++;
        if (hi - lo >= 2) vib.add(p);
      }
      // A step near the start of a freshly attacked note (after silence or a dip in loudness), up to
      // 2 1/2 semitones below it and before the note's own pitch is first reached, is a scoop into
      // the note: a scoop and a vibrato swing can cancel out into a flat moment. In the same way a
      // step just below the note at its very end, where the sound stops or is attacked again, is a
      // fall-off. (A quick note reached or left without a new attack is neither.)
      const attackNear = (k0) => { for (let k = Math.max(1, k0 - 3); k <= Math.min(n - 2, k0 + 3); k++) if (dipDepth(k, Math.max(0, k - span), Math.min(n - 1, k + span)) > 0) return true; return false; };
      const fresh = sg.a === 0 || isNaN(mf[sg.a - 1]) || attackNear(sg.a), endsHere = sg.b === n - 1 || isNaN(mf[sg.b + 1]) || attackNear(sg.b + 1);
      let reached = sg.b; for (let k = sg.a; k <= sg.b; k++) if (!isNaN(mf[k]) && Math.abs(mf[k] - centre) <= 0.35) { reached = k; break; }
      const scoopEnd = sg.a + Math.round(0.15 / hop), below = (p) => p.level < centre && centre - p.level <= 2.5;
      // A step at either edge within a semitone of the neighbouring piece it touches is that
      // neighbour's last (or first) moment, read through the window: it stays where step 3 put it.
      const prevL = segs[si - 1] && segs[si - 1].b >= sg.a - 3 ? edgeLevel(segs[si - 1], true) : [];
      const nextL = segs[si + 1] && segs[si + 1].a <= sg.b + 3 ? edgeLevel(segs[si + 1], false) : [];
      // A piece made only of steady steps a clear interval apart (two quick notes that step 3 left together, with no
      // note of their own around them) has no middle for the steps to swing about: the steps are the notes.
      // (but steps lying close either side of the neighbouring note's pitch are that note's vibrato carried on into its
      //  fading end, not quick notes: they stay with it)
      const straddles = (levels) => levels.some((L) => L === L && pls.every((p) => Math.abs(p.level - L) < 1.3) && pls.some((p) => p.level > L + 0.4) && pls.some((p) => p.level < L - 0.4));
      const onlySteps = pls.length >= 2 && restLen < PL && pls.every((p, j) => j === 0 || Math.abs(p.level - pls[j - 1].level) >= 0.75) && !straddles(prevL) && !straddles(nextL);
      if (onlySteps) pls = pls.slice(); else pls = pls.filter((p) => !vib.has(p) && !(fresh && below(p) && (p.s - sg.a <= 2 || (p.s <= scoopEnd && p.e < reached))) && !(endsHere && below(p) && sg.b - p.e <= 2) &&
        !(p.s - sg.a <= 2 && nearAny(p.level, prevL)) && !(sg.b - p.e <= 2 && nearAny(p.level, nextL)));
      if (!pls.length) { withQuick.push(sg); continue; }
      const anchors = [];
      // between quick notes: the note's own pitch held again (a piece of its own), or only the move
      // (a return to the note's own pitch needs one reading less, but must hold still: a slide that
      //  only passes through it does not count)
      const between = (s, e) => {
        let f = -1, l = -1, c = 0, lo = Infinity, hi = -Infinity;
        for (let j = s; j <= e; j++) if (!isNaN(mf[j]) && !isNaN(m[j]) && Math.abs(mf[j] - centre) <= 0.35) { if (f < 0) f = j; l = j; c++; lo = Math.min(lo, m[j]); hi = Math.max(hi, m[j]); }
        if (c >= Math.max(2, PL - 1) && (hi - lo <= 2 * SPREAD || steady.some((p) => p.s <= l && p.e >= f && Math.abs(p.level - centre) < 0.35))) anchors.push({ s: f, e: l, level: centre });
      };
      let from = sg.a;
      for (const p of pls) { if (p.s > from) between(from, p.s - 1); anchors.push(Object.assign(p, { quick: true })); from = p.e + 1; }
      if (from <= sg.b) between(from, sg.b);
      // cut each move where the pitch comes nearer the next level than the last
      let pieceStart = sg.a;
      for (let i = 0; i < anchors.length - 1; i++) {
        const A = anchors[i], B = anchors[i + 1];
        let cut = B.s;
        for (let j = A.e + 1; j < B.s; j++) if (!isNaN(mf[j]) && Math.abs(mf[j] - B.level) < Math.abs(mf[j] - A.level)) { cut = j; break; }
        withQuick.push({ a: pieceStart, b: cut - 1, why: 'pitch', quick: true }); // (every piece here holds its pitch)
        pieceStart = cut;
      }
      withQuick.push({ a: pieceStart, b: sg.b, why: sg.why, quick: true });
    }
    segs = withQuick;
    // 4. split repeated notes at clear dips in loudness
    const split2 = [];
    for (const sg of segs) {
      let cur = sg.a;
      for (let k = sg.a + minFrames; k <= sg.b - minFrames; k++) {
        if (k - cur < minFrames) continue;
        if (dipDepth(k, cur, sg.b) > 0 || gapAt(k, cur, sg.b)) {
          split2.push({ a: cur, b: k - 1, why: 'artic' });
          cur = k + 1;
        }
      }
      split2.push({ a: cur, b: sg.b, why: sg.why, quick: sg.quick });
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
        a: sg.a, b: sg.b, why: sg.why, quick: !!sg.quick,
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
      if (g.held || g.quick || g.end - g.start > 0.25) continue;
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
        if (nt.end - nt.start >= minDur || nt.quick) continue; // (a quick note held its pitch: it stays)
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
      // With "fast runs and ornaments" on, a jump inside a note that holds its new pitch steadily
      // (a yodel-like flip up and back) is taken as sung: the singer asked for ornaments to be kept.
      if (inside && orn && steadyStretches(b.a, b.b, true).length) continue;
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
      if (isFinite(lo) && before > 0 && after > 0 && lo < 0.55 * Math.min(before, after)) return true;
      for (let j = Math.max(1, k - 2); j <= Math.min(n - 2, k + 2); j++) if (gapAt(j, Math.max(0, k - 13), Math.min(n - 1, k + 13))) return true;
      return false;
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
    // the original sound (at most 48 kHz) for the high band; a damaged sample there only skips that moment's reading
    const hi = sr >= 32000 ? { x: sr > 50000 ? SC.resample(samples, sr, 48000) : samples, sr: sr > 50000 ? 48000 : sr } : null;
    const meas = await SC.measure(x, SC.ANALYSIS_RATE, { voicing: 0.18 + sens * 0.24, gate: 0.11 - sens * 0.08, shouldCancel:opts.shouldCancel, hi }, onProgress);
    const seg = SC.segment(meas, { ornaments: !!opts.ornaments });
    let id = 1;
    seg.notes.forEach((nt) => { nt.id = 'n' + (id++) + '_' + Math.random().toString(36).slice(2, 7); nt.span = [nt.start, nt.end]; });
    const line = [];
    for (let i = 0; i < meas.m.length; i++) line.push(isNaN(meas.m[i]) ? null : Math.round(meas.m[i] * 100) / 100);
    return {
      notes: seg.notes, tuningCents: seg.tuningCents, driftCents: seg.driftCents,
      line: { t0: meas.t.length ? +meas.t[0].toFixed(4) : 0, hop: meas.hop, m: line },
      duration: samples.length / sr,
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
    const kept = old.filter((n) => n.edited || n.transposed);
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
  /* The guitar the tab is for: open strings (low to high) and a capo. With a capo the strings start
     higher, the tab counts frets from the capo, and the neck above it is shorter; positions above
     the comfortable 15th fret (counted on the neck) are still used only when needed. */
  SC.guitarSetup = function (open, capo) {
    open = open || SC.STANDARD_TUNING; capo = Math.max(0, Math.min(11, Math.round(+capo || 0)));
    return { open, capo, tuning: open.map((s) => s + capo), maxFret: SC.MAX_FRET - capo, comfort: Math.max(0, SC.COMFORT_FRET - capo) };
  };
  // String names for a tab, low to high, the top string in lower case (E A D G B e in standard tuning)
  SC.stringLabels = function (open, flats) {
    const n = (open || SC.STANDARD_TUNING).map((m) => (flats ? SC.pitchClassFlat(m) : SC.pitchClass(m)));
    n[n.length - 1] = n[n.length - 1].toLowerCase();
    return n;
  };
  // Where the reach of a guitar setup ends, in words ("the open low E string", "the 24th fret of the high E string")
  SC.lowEnd = (g, flats) => { const l = SC.stringLabels(g.open, flats)[0]; return g.capo ? `the low ${l} string at the capo` : `the open low ${l} string`; };
  SC.highEnd = (g, flats) => `the ${SC.MAX_FRET}th fret of the high ${SC.stringLabels(g.open, flats)[g.open.length - 1].toUpperCase()} string`;
  SC.positions = function (midi, tuning, maxFret) {
    const c = [];
    tuning.forEach((open, s) => { const f = midi - open; if (f >= 0 && f <= maxFret) c.push({ s, f }); });
    return c;
  };

  /* Which notes the tab cannot show at an octave setting, and why. The tab reaches sounding pitches
     from the open low string to the last fret of the high string (E2 to E6 in standard tuning with
     24 frets), and one octave setting applies to the whole melody. So at setting k it shows sung
     notes from low - 12k to high - 12k (two octaves down: E4 to E8, above anything detection reads,
     which stops at about G#7). Returns the indexes of the notes out of range, that sung range, and
     the other settings that would place all of them. Nothing is changed: the notes keep their
     pitch; the setting stays the user's choice. */
  SC.tabRange = function (midis, k, tuning, maxFret) {
    tuning = tuning || SC.STANDARD_TUNING; maxFret = maxFret == null ? SC.MAX_FRET : maxFret;
    const lo = Math.min.apply(null, tuning), hi = Math.max.apply(null, tuning) + maxFret;
    const fits = (m, sh) => m + 12 * sh >= lo && m + 12 * sh <= hi;
    const out = [];
    midis.forEach((m, i) => { if (!fits(m, k)) out.push(i); });
    return { out, low: lo - 12 * k, high: hi - 12 * k, others: out.length ? SC.settingsNear(k).filter((sh) => out.every((i) => fits(midis[i], sh))) : [] };
  };
  // The other octave settings, nearest to k first (so a suggestion moves the tab as little as possible).
  SC.settingsNear = (k) => [0, 1, -1, 2, -2].filter((sh) => sh !== k).sort((a, b) => Math.abs(a - k) - Math.abs(b - k));
  /* One note at octave setting k: the pitch the guitar would play, whether it can, and if not, whether
     it is below the open low string or above the last fret, and which other settings would place it. */
  SC.noteReach = function (midi, k, tuning, maxFret) {
    tuning = tuning || SC.STANDARD_TUNING; maxFret = maxFret == null ? SC.MAX_FRET : maxFret;
    const low = Math.min.apply(null, tuning), high = Math.max.apply(null, tuning) + maxFret, target = midi + 12 * k;
    const fits = (sh) => midi + 12 * sh >= low && midi + 12 * sh <= high;
    return { target, low, high, playable: fits(k), below: target < low, above: target > high, settings: SC.settingsNear(k).filter(fits) };
  };
  /* How every octave setting fits the WHOLE melody: how many notes it places, and which notes would
     fall below the open low string or above the last fret. A setting is "available" when it places
     as many notes as the best setting does, so choosing it can never turn playable notes into ?.
     all: some setting places every note. */
  SC.octaveOptions = function (midis, tuning, maxFret) {
    tuning = tuning || SC.STANDARD_TUNING; maxFret = maxFret == null ? SC.MAX_FRET : maxFret;
    const lo = Math.min.apply(null, tuning), hi = Math.max.apply(null, tuning) + maxFret;
    const options = [0, 1, -1, 2, -2].map((k) => {
      const below = [], above = [];
      midis.forEach((m, i) => { const t = m + 12 * k; if (t < lo) below.push(i); else if (t > hi) above.push(i); });
      return { k, placed: midis.length - below.length - above.length, below, above };
    });
    const best = Math.max.apply(null, options.map((o) => o.placed));
    options.forEach((o) => { o.available = o.placed === best; });
    return { options, best, all: best === midis.length, lo, hi };
  };
  /* Why no one setting fits every note (only meaningful when octaveOptions(...).all is false): the
     melody's lowest and highest notes, and which of them blocks which settings. lowNeeds: the lowest
     setting that places the lowest note; highAllows: the highest setting that places the highest note.
     tooWide: the melody spans more than the guitar's whole range. */
  SC.rangeConflict = function (midis, tuning, maxFret) {
    tuning = tuning || SC.STANDARD_TUNING; maxFret = maxFret == null ? SC.MAX_FRET : maxFret;
    const lo = Math.min.apply(null, tuning), hi = Math.max.apply(null, tuning) + maxFret;
    const min = Math.min.apply(null, midis), max = Math.max.apply(null, midis);
    return { min, max, lo, hi, lowNeeds: Math.ceil((lo - min) / 12), highAllows: Math.floor((hi - max) / 12), tooWide: max - min > hi - lo };
  };
  /* The automatic octave setting. The number of notes placed comes first, absolutely: a setting that
     places every note always beats one that loses any. Only between settings that place the same
     number does comfort count: fewer notes that need frets above COMFORT_FRET, then low positions
     and a small shift. (Among settings that fit within 15 frets this is exactly the choice made
     before v0.6.4.) */
  SC.chooseOctaveShift = function (midis, tuning, maxFret, comfort) {
    tuning = tuning || SC.STANDARD_TUNING; maxFret = maxFret == null ? SC.MAX_FRET : maxFret; comfort = comfort == null ? SC.COMFORT_FRET : comfort;
    if (!midis.length) return 0;
    let best = 0, bestKey = null;
    for (const k of [0, 1, -1, 2, -2]) {
      let inRange = 0, fretSum = 0, high = 0;
      for (const m of midis) {
        const ps = SC.positions(m + 12 * k, tuning, maxFret);
        if (ps.length) { inRange++; const f = Math.min.apply(null, ps.map((p) => p.f)); fretSum += f; if (f > comfort) high++; }
      }
      const key = [inRange, -high, -((inRange ? (fretSum / inRange) * 0.3 : 0) + Math.abs(k))];
      const better = !bestKey || key[0] > bestKey[0] || (key[0] === bestKey[0] && (key[1] > bestKey[1] || (key[1] === bestKey[1] && key[2] > bestKey[2])));
      if (better) { bestKey = key; best = k; }
    }
    return best;
  };
  /* The setting "Fit melody to guitar" applies when the chosen one leaves notes as ? that another
     setting could place: the available setting nearest to the current one (ties: the automatic
     choice). Returns k itself when it is already available. */
  SC.fitShift = function (midis, k, tuning, maxFret, comfort) {
    const r = SC.octaveOptions(midis, tuning, maxFret), auto = SC.chooseOctaveShift(midis, tuning, maxFret, comfort);
    const av = r.options.filter((o) => o.available).map((o) => o.k);
    if (av.includes(k)) return k;
    return av.sort((a, b) => Math.abs(a - k) - Math.abs(b - k) || (b === auto) - (a === auto))[0];
  };

  /* Chooses a playable string/fret for each note. style (a fingering preference, kept with the idea):
     'easy' (the default): low on the neck, open strings welcome, the hand moving as little as possible.
       A position above COMFORT_FRET costs extra, so it is chosen only when the note has no lower one
       (in 20,000 random melodies that fit within 15 frets, the fingering came out exactly as with a
       15-fret limit).
     'position': one hand position: the four-fret stretch of the neck (plus open strings) that holds
       the most of the melody, low on the neck between equals; notes outside it are fetched from as
       near as possible.
     'closed': no open strings (for a melody to bend, slide or mute): an open string only when the note
       has no fretted position.
     Every style places exactly the same notes; only where they are played differs. */
  SC.FINGERINGS = ['easy', 'position', 'closed'];
  SC.fingerTab = function (midis, tuning, maxFret, comfort, style) {
    tuning = tuning || SC.STANDARD_TUNING; maxFret = maxFret == null ? SC.MAX_FRET : maxFret; comfort = comfort == null ? SC.COMFORT_FRET : comfort;
    const opts = midis.map((m) => SC.positions(m, tuning, maxFret));
    const high = (p) => (p.f > comfort ? 5 : 0);
    const reach = (a, b) => { const d = Math.abs(a.f - b.f); return (d <= 3 ? d * 0.5 : 1.5 + (d - 3) * 1.2) + 0.15 * Math.abs(a.s - b.s); };
    if (style === 'position') {
      let best = null;
      for (let b = 1; b + 3 <= Math.max(4, maxFret); b++) {
        const away = (p) => (p.f === 0 ? 0.6 : p.f < b ? b - p.f : p.f > b + 3 ? p.f - b - 3 : 0);
        const r = SC.viterbi(opts, (p) => 4 * away(p) + 0.02 * p.f + high(p), (x, y) => 0.08 * Math.abs(x.f - y.f) + 0.05 * Math.abs(x.s - y.s));
        if (!best || r.cost < best.cost - 1e-9) best = r;
      }
      return best ? best.res : new Array(midis.length).fill(null);
    }
    if (style === 'closed') return SC.viterbi(opts, (p) => (p.f === 0 ? 20 : 0.12 * p.f) + high(p), reach).res;
    return SC.viterbi(opts, (p) => (p.f === 0 ? 0 : 0.12 * p.f) + high(p), (a, b) => (a.f === 0 || b.f === 0 ? 0.4 + 0.05 * Math.abs(a.s - b.s) : reach(a, b))).res;
  };
  // The cheapest path through each run of playable notes (own: a position's cost, move: from one to the next)
  SC.viterbi = function (opts, own, move) {
    const res = new Array(opts.length).fill(null);
    let total = 0, i = 0;
    while (i < opts.length) {
      if (!opts[i].length) { i++; continue; }
      let j = i;
      while (j + 1 < opts.length && opts[j + 1].length) j++;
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
      const m = Math.min.apply(null, cost);
      let idx = cost.indexOf(m); total += m;
      for (let k = j; k >= i; k--) {
        res[k] = opts[k][idx];
        if (k > i) idx = back[k - i - 1][idx];
      }
      i = j + 1;
    }
    return { res, cost: total };
  };

  /* g: the guitar (SC.guitarSetup) with its tuning's name (label) and whether its names use flats;
     standard tuning with no capo when left out. */
  SC.textTab = function (notes, frets, octaveShift, g) {
    g = g || Object.assign(SC.guitarSetup(), { label: 'Standard tuning (E A D G B E)' });
    const labels = SC.stringLabels(g.open, g.flats).slice().reverse(), lw = Math.max.apply(null, labels.map((l) => l.length));
    const rows = labels.map((l) => l.padEnd(lw, ' ') + '|');
    let names = ' '.repeat(lw + 1);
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
    // a ? is explained, never left as a mystery: which note, the pitch the guitar would need, and why
    const why = [];
    notes.forEach((nt, i) => {
      if (frets[i]) return;
      const r = SC.noteReach(nt.midi, octaveShift || 0, g.tuning, g.maxFret);
      why.push(`${SC.midiName(nt.midi)} would be ${SC.midiName(r.target)}, ${r.below ? 'below ' + SC.lowEnd(g, g.flats) + ' (' + SC.midiName(r.low) + ')' : 'above ' + SC.highEnd(g, g.flats) + ' (' + SC.midiName(r.high) + ')'}`);
    });
    const std = !g.capo && g.open.join() === SC.STANDARD_TUNING.join();
    const foot = why.length ? `\n? = not playable ${std ? 'in standard tuning' : 'in this tuning'} within ${SC.MAX_FRET} frets at this octave setting: ${[...new Set(why)].join('; ')}. The notes themselves are unchanged.\n` : '';
    const capoNote = g.capo ? `Capo ${g.capo}: fret numbers count from the capo.\n` : '';
    return g.label + '\n' + capoNote + shiftNote + '\nSung notes:\n' + names.trimEnd() + '\n\n' + rows.map((r) => r + '|').join('\n') + '\n' + foot;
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
  /* A plain PCM WAV file (what Song Catcher records): its format and where its samples are, or null
     for anything else (compressed or unusual files are decoded by the browser instead). */
  SC.wavInfo = function (buf) {
    if (!buf || buf.byteLength < 44) return null;
    const v = new DataView(buf), tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
    let fmt = null;
    for (let o = 12; o + 8 <= buf.byteLength;) {
      const id = tag(o), size = v.getUint32(o + 4, true), body = o + 8;
      if (id === 'fmt ' && size >= 16 && body + 16 <= buf.byteLength) fmt = { format: v.getUint16(body, true), channels: v.getUint16(body + 2, true), sr: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
      if (id === 'data') {
        if (!fmt || fmt.format !== 1 || fmt.bits !== 16 || fmt.channels < 1 || fmt.channels > 2 || fmt.sr < 8000 || fmt.sr > 192000) return null;
        const bytes = Math.min(size, buf.byteLength - body), frame = 2 * fmt.channels, frames = Math.floor(bytes / frame);
        return { channels: fmt.channels, sr: fmt.sr, offset: body, frames, duration: frames / fmt.sr };
      }
      o = body + size + (size & 1);
    }
    return null;
  };
  /* The samples from `from` to `to` seconds of such a WAV, as a new WAV, copied byte for byte (no decoding,
     so it works for recordings too long to decode on a phone). Returns { buf, frames, sr } or null. */
  SC.wavSlice = function (buf, from, to) {
    const w = SC.wavInfo(buf);
    if (!w) return null;
    const i0 = Math.max(0, Math.min(w.frames, Math.round(from * w.sr))), i1 = Math.max(i0, Math.min(w.frames, Math.round(to * w.sr)));
    const frame = 2 * w.channels, n = (i1 - i0) * frame, out = new ArrayBuffer(44 + n), v = new DataView(out);
    const put = (o, s) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    put(0, 'RIFF'); v.setUint32(4, 36 + n, true); put(8, 'WAVE'); put(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, w.channels, true); v.setUint32(24, w.sr, true); v.setUint32(28, w.sr * frame, true);
    v.setUint16(32, frame, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, n, true);
    new Uint8Array(out, 44).set(new Uint8Array(buf, w.offset + i0 * frame, n));
    return { buf: out, frames: i1 - i0, sr: w.sr };
  };
  SC.floatToInt16 = function (f) {
    const o = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); o[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
    return o;
  };

  /* program: General MIDI instrument for the track (default 25 = acoustic guitar, steel), so an
     exported file can carry the instrument chosen in the app (piano 0, guitar 24, trumpet 56, flute 73).
     opts is optional: { bpm, title, keySignature: { fifths, minor } }. The legacy default remains
     exactly 120 BPM; Suite lane 2 always supplies Jason's explicit tempo instead of assuming it. */
  SC.midiFile = function (notes, octaveShift, program, opts) {
    opts = opts || {};
    const bpm = opts.bpm == null ? 120 : +opts.bpm;
    if (!Number.isFinite(bpm) || bpm <= 0 || bpm > 1000) throw new Error('MIDI tempo must be positive and at most 1000 BPM');
    const tps = 480 * bpm / 60; // 480 ticks per quarter; explicit tempo, never a Suite guess
    const ev = [];
    const sorted = notes.slice().sort((a, b) => a.start - b.start);
    const pitches = sorted.map((nt) => Math.max(0, Math.min(127, nt.midi + 12 * (octaveShift || 0))));
    // Group overlapping same-pitch notes into coverage chains. Each written note still starts on
    // its own row (so a repeat articulates), while the chain's final note carries the union's end;
    // a short note inside a longer held note can no longer leave a silent gap behind it.
    const groups = new Map(), coverage = new Array(sorted.length), chainOf = new Array(sorted.length), nextSame = new Array(sorted.length).fill(-1);
    sorted.forEach((nt, i) => { const p = pitches[i]; if (!groups.has(p)) groups.set(p, []); groups.get(p).push(i); });
    for (const indices of groups.values()) {
      let chain = -1, end = -Infinity; const ends = [];
      indices.forEach((idx, k) => {
        const nt = sorted[idx];
        if (k === 0 || nt.start >= end) { chain++; end = nt.end; ends[chain] = end; }
        else { end = Math.max(end, nt.end); ends[chain] = end; }
        coverage[idx] = chain; chainOf[idx] = chain;
        if (k) nextSame[indices[k - 1]] = idx;
      });
      for (const idx of indices) coverage[idx] = ends[coverage[idx]];
    }
    // Corrupt/imported rows can start the same pitch at the same tick. Within one coverage chain,
    // keep one note-on (the last row, which shares the chain's full coverage) instead of emitting an
    // off one tick later that would cut the longer note in many players. Distinct chains still get
    // their own note-ons even when sub-tick rounding gives them the same start. JSON retains every row.
    const lastOn = new Map();
    sorted.forEach((nt, k) => lastOn.set(pitches[k] + ':' + Math.round(nt.start * tps) + ':' + chainOf[k], k));
    sorted.forEach((nt, k) => {
      const p = pitches[k], on = Math.round(nt.start * tps);
      if (lastOn.get(p + ':' + on + ':' + chainOf[k]) !== k) return;
      let off = Math.max(on + 1, Math.round(coverage[k] * tps));
      const next = nextSame[k];
      if (next >= 0) { const qOn = Math.round(sorted[next].start * tps); if (qOn < off) off = qOn; }
      off = Math.max(on + 1, off); // note-off precedes note-on at the same tick
      ev.push({ t: on, o: 1, b: [0x90, p, 90] });
      ev.push({ t: off, o: 0, b: [0x80, p, 0] });
    });
    ev.sort((a, b) => a.t - b.t || a.o - b.o);
    const vlq = (n) => { const out = [n & 0x7f]; while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80); return out; };
    const trackName = String(opts.title || 'Song Catcher melody').normalize('NFKD').replace(/[^\x20-\x7e]/g, '-').slice(0, 127);
    const name = Array.from(trackName).map((c) => c.charCodeAt(0));
    let data = [0, 0xff, 0x03, name.length].concat(name);
    const microseconds = Math.round(60000000 / bpm);
    if (microseconds < 1 || microseconds > 0xffffff) throw new Error('MIDI tempo does not fit the three-byte tempo meta field');
    data = data.concat([0, 0xff, 0x51, 3, (microseconds >>> 16) & 255, (microseconds >>> 8) & 255, microseconds & 255]);
    if (opts.keySignature != null) {
      const ks = opts.keySignature, fifths = Math.round(+ks.fifths), minor = ks.minor === true ? 1 : 0;
      if (!Number.isInteger(fifths) || fifths < -7 || fifths > 7) throw new Error('MIDI key signature must be from -7 to +7 fifths');
      data = data.concat([0, 0xff, 0x59, 2, fifths & 255, minor]);
    }
    data = data.concat([0, 0xc0, program == null ? 25 : Math.max(0, Math.min(127, program | 0))]);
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
