/* Song Catcher — guitar tuner logic: which note is sounding and how far off it is, with a steady
   display (no flicker, a stable "in tune", and brief octave mistakes ignored). No screen code here,
   so it can be tested in Node; the tuner screen is in perform.js. */
(function (root) {
  'use strict';
  const SC = root.SC || (typeof require === 'function' ? require('./detect.js') : null);
  const T = {};
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  T.A4 = 440;
  T.STRING_NAMES = ['E', 'A', 'D', 'G', 'B', 'e'];
  T.noteName = (midi) => NAMES[((midi % 12) + 12) % 12];
  T.octave = (midi) => Math.floor(midi / 12) - 1;
  T.freqOf = (midi) => T.A4 * Math.pow(2, (midi - 69) / 12);
  T.midiOf = (f) => 69 + 12 * Math.log2(f / T.A4);

  /* One reading from a stretch of sound. Without a target: the nearest note. With a target (a
     chosen string), cents are measured from that string; a reading an octave off the string (a
     harmonic, or the tracker's octave mistake) is folded back to it and flagged. */
  T.read = function (freq, target) {
    const m = T.midiOf(freq);
    if (target == null) {
      const n = Math.round(m);
      return { midi: n, cents: (m - n) * 100, freq };
    }
    let diff = m - target, octaveFolded = false;
    for (const k of [-12, 12, -24, 24]) if (Math.abs(diff + k) < 0.5 && Math.abs(diff) >= 0.5) { diff += k; octaveFolded = true; break; }
    return { midi: target, cents: diff * 100, freq, octaveFolded };
  };
  T.reading = (p, target) => (p ? Object.assign(T.read(p.freq, target), { faint: !!p.faint }) : null);
  /* Pitch of one stretch of microphone sound: null when the sound is too weak or not clearly a note. */
  T.detect = function (buf, sr, opts) {
    const p = SC.pitchFrame(buf, sr, Object.assign({ minF: 60, maxF: 1400, threshold: 0.15, minRms: 0.003 }, opts || {}));
    if (!p || p.clarity < 0.75) return null;
    p.faint = p.clarity < 0.97; // clear enough to know the note, not to measure cents (a fading string, noise)
    return p;
  };

  /* Turns a stream of readings into what the tuner shows:
     - the note changes only after the new note has held for a few readings (no flicker);
     - a jump of exactly an octave must hold longer (usually a momentary misreading);
     - cents are the median of the last few clear readings; faint ones (a fading string) keep the
       note shown but never move the cents or decide "in tune";
     - "in tune" only after staying within 3 cents for 0.4 s, and it stays until clearly off (7 cents);
     - the reading is kept briefly through a short gap, then cleared. */
  T.Steady = function (opts) {
    opts = Object.assign({ hold: 3, octaveHold: 6, window: 5, inCents: 3, outCents: 7, inMs: 400, keepMs: 600 }, opts || {});
    let shown = null, pending = null, pendingN = 0, recent = [], inSince = 0, inTune = false, lastAt = -1e9, faint = false;
    const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
    this.reset = () => { shown = null; pending = null; pendingN = 0; recent = []; inSince = 0; inTune = false; faint = false; };
    this.push = (r, now) => {
      if (!r) {
        if (shown && now - lastAt > opts.keepMs) this.reset();
        return this.state(now, true);
      }
      lastAt = now;
      if (!shown || r.midi === shown.midi) { pending = null; pendingN = 0; if (!shown) shown = { midi: r.midi }; }
      else {
        if (pending === r.midi) pendingN++; else { pending = r.midi; pendingN = 1; }
        const need = Math.abs(r.midi - shown.midi) % 12 === 0 ? opts.octaveHold : opts.hold;
        if (pendingN < need) return this.state(now, false);
        shown = { midi: r.midi }; recent = []; inSince = 0; inTune = false; pending = null; pendingN = 0;
      }
      faint = !!r.faint;
      if (faint && recent.length) return this.state(now, false);
      recent.push(r.cents); if (recent.length > opts.window) recent.shift();
      shown.cents = median(recent); shown.octaveFolded = !!r.octaveFolded; shown.freq = r.freq;
      if (faint) return this.state(now, false);
      const a = Math.abs(shown.cents);
      if (inTune) { if (a > opts.outCents) { inTune = false; inSince = 0; } }
      else if (a <= opts.inCents) { if (!inSince) inSince = now; if (now - inSince >= opts.inMs) inTune = true; }
      else inSince = 0;
      return this.state(now, false);
    };
    this.state = (now, quiet) => (shown && shown.cents != null ? {
      midi: shown.midi, name: T.noteName(shown.midi), octave: T.octave(shown.midi), cents: Math.round(shown.cents * 10) / 10,
      direction: inTune ? 'in tune' : shown.cents > 0 ? 'tune down' : 'tune up', inTune, octaveFolded: shown.octaveFolded, quiet: !!quiet, faint,
    } : null);
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = T;
  else root.SCTuner = T;
})(typeof window !== 'undefined' ? window : this);
