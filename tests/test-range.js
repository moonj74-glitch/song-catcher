// Song Catcher (SONG WRITERv11): the range of the voice, low and high, through the real analysis path (SC.analyze at
// the recording's own rate, 44.1 and 48 kHz) and the live pitch line (SC.livePitch). Synthetic sound only: sustained
// voice-like and whistle-like tones, weak and missing fundamentals, a phone-like microphone that weakens the lowest
// notes, quiet and breathy notes, vibrato, quick notes, scales, leaps, and the things that must not become notes
// (silence, noise, rumble, mains hum). Jason reported that some high and low notes were not caught.
const SC = require('../song-catcher/detect.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const NAME = (m) => SC.midiName(m), hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
let seed = 0x2545f491; const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };

// a sustained tone: harm = harmonic amplitudes (harmonics above half the rate are left out)
function tone(sr, midi, dur, o = {}) {
  const harm = o.harm || [1, 0.5, 0.33, 0.2, 0.12], amp = o.amp || 0.25, n = Math.round(dur * sr), x = new Float32Array(n + Math.round(0.25 * sr));
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, f = hz(midi + (o.vib ? o.vib * Math.sin(2 * Math.PI * 5.5 * t) : 0));
    ph += 2 * Math.PI * f / sr;
    let v = 0; harm.forEach((h, k) => { if ((k + 1) * f < sr / 2) v += h * Math.sin((k + 1) * ph); });
    x[i] = amp * Math.min(1, t / 0.03, (dur - t) / 0.03) * v;
  }
  return x;
}
// a phrase of separate notes in a more voice-like sound: harmonics falling 12 dB an octave, an "ah" vowel, small
// jitter and breath noise (relative to the voice). notes: [[midi, seconds, loudness]]; gaps of 0.1 s.
function vowelGain(f) { let g = 0.08; for (const [c, bw] of [[700, 130], [1220, 70], [2600, 160]]) g += 1 / (1 + ((f - c) / bw) ** 2); return g; }
function voice(sr, notes, o = {}) {
  const tot = notes.reduce((a, n) => a + n[1] + 0.1, 0), x = new Float32Array(Math.round((tot + 0.3) * sr));
  let t0 = 0;
  for (const [m, dur, amp] of notes) {
    const f0 = hz(m), n = Math.round(dur * sr), start = Math.round(t0 * sr), H = Math.max(1, Math.min(40, Math.floor((o.maxH || 8000) / f0)));
    const g = []; let norm = 0;
    for (let k = 1; k <= H; k++) { g.push((1 / (k * k)) * (o.plain ? 1 : vowelGain(k * f0))); norm += g[k - 1] ** 2 / 2; }
    norm = Math.sqrt(norm);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr; ph += 2 * Math.PI * f0 * (1 + 0.004 * (rnd() * 2 - 1)) * Math.pow(2, (o.vib ? o.vib * Math.sin(2 * Math.PI * 5.5 * t) : 0) / 12) / sr;
      let v = 0; for (let k = 1; k <= H; k++) v += g[k - 1] * Math.sin(k * ph);
      x[start + i] = amp * Math.min(1, t / 0.04, (dur - t) / 0.04) * (v / norm + (o.breath == null ? 0.05 : o.breath) * 1.73 * (rnd() * 2 - 1));
    }
    t0 += dur + 0.1;
  }
  return x;
}
// a phone-like microphone: two first-order high-pass stages (it weakens the lowest notes)
function phone(x, sr, fc) { const a = 1 / (1 + 2 * Math.PI * fc / sr); for (let p = 0; p < 2; p++) { let py = 0, px = 0; for (let i = 0; i < x.length; i++) { const y = a * (py + x[i] - px); px = x[i]; py = y; x[i] = y; } } return x; }
const notesOf = async (x, sr, o) => (await SC.analyze(x, sr, o || {})).notes.map((n) => n.midi);
const names = (ms) => ms.map(NAME).join(' ');

(async () => {
  const VR = SC.VOICE_RANGE || {}, livePitch = SC.livePitch || (() => null); // (absent before this repair: the checks then fail rather than stop)
  ok(VR.low === 28 && VR.high === 4600, `The documented reach of a reading: ${VR.low}-${VR.high} Hz`);

  // ---------- the failures Jason's report pointed to, as they were (each failed on 2e9439b) ----------
  for (const sr of [44100, 48000]) {
    const low = []; for (const m of [24, 28, 31, 33]) low.push(names(await notesOf(tone(sr, m, 0.7), sr)));
    ok(low.join('|') === 'C1|E1|G1|A1', `${sr / 1000} kHz: low notes below B1 are found (C1 33 Hz, E1 41 Hz, G1 49 Hz, A1 55 Hz): ${low.join(', ')} (nothing at all before)`);
    const high = []; for (const m of [106, 108]) high.push(names(await notesOf(tone(sr, m, 0.7, { harm: [1, 0.3] }), sr)));
    ok(high.join('|') === 'A#7|C8', `${sr / 1000} kHz: whistle-high notes are found (A#7 3.7 kHz, C8 4.2 kHz): ${high.join(', ')} (nothing, or F6, before)`);
  }
  { const sr = 44100, got = [];
    for (const m of [36, 38, 40]) got.push(names(await notesOf(phone(voice(sr, [[57, 0.5, 0.2], [m, 0.6, 0.024], [57, 0.5, 0.2]]), sr, 100), sr)));
    ok(got.join('|') === 'A3 C2 A3|A3 D2 A3|A3 E2 A3', `A soft low note (C2, D2, E2) through a phone-like microphone, between louder A3s, is kept: ${got.join(' / ')} (it fell under the loudness gate before)`); }

  // ---------- every semitone, C1 to C8, at both rates ----------
  for (const sr of [44100, 48000]) for (const [label, o, top] of [['voice-like', {}, 108], ['whistle-like (sine)', { harm: [1] }, 108], ['weak fundamental', { harm: [0.15, 1, 0.7, 0.5, 0.3] }, 96], ['phone microphone (fundamental weakened below 120 Hz)', { phone: 120 }, 108]]) {
    const bad = [];
    for (let m = 24; m <= top; m++) { let x = tone(sr, m, 0.6, o); if (o.phone) x = phone(x, sr, o.phone); const g = await notesOf(x, sr); if (g.length !== 1 || g[0] !== m) bad.push(`${NAME(m)}→${names(g) || 'nothing'}`); }
    ok(!bad.length, `${sr / 1000} kHz, ${label}: every semitone from C1 to ${NAME(top)} is one right note, right octave` + (bad.length ? ': wrong ' + bad.join(', ') : ''));
  }
  { const g = [await notesOf(tone(44100, 21, 0.6), 44100), await notesOf(tone(44100, 20, 0.6), 44100)];
    ok(g.every((x) => x.length === 0), 'Below the reach (A0 27.5 Hz, G#0 26 Hz) nothing is reported, rather than a wrong note'); }

  // ---------- singing: breathy, falsetto, quiet, vibrato, scales, leaps, quick notes ----------
  for (const [label, o, targets] of [['breathy', { breath: 0.2 }, [24, 28, 33, 40, 88, 96, 100]], ['falsetto (few harmonics)', { maxH: 2500, breath: 0.12 }, [79, 84, 88, 91, 96]], ['whistle', { maxH: 1, plain: true, breath: 0.02 }, [84, 91, 96, 100, 103, 106, 108]]]) {
    const bad = [];
    for (const t of targets) for (const amp of [1, 0.3, 0.12]) { const g = names(await notesOf(phone(voice(44100, [[57, 0.5, 0.2], [t, 0.6, 0.2 * amp], [57, 0.5, 0.2]], o), 44100, 100), 44100)); if (g !== `A3 ${NAME(t)} A3`) bad.push(`${NAME(t)}@${amp}: ${g}`); }
    ok(!bad.length, `${label} notes (${targets.map(NAME).join(' ')}), loud, at 30 % and at 12 % of the phrase, through a phone-like microphone, are each one right note` + (bad.length ? ': ' + bad.join('; ') : ''));
  }
  for (const sr of [44100, 48000]) {
    const sc = []; for (let m = 36; m <= 84; m += 2) sc.push([m, 0.3, 0.2]);
    const g1 = await notesOf(voice(sr, sc), sr), lo = [24, 26, 28, 29, 31, 33, 35, 36], hi = [84, 86, 88, 89, 91, 93, 95, 96, 98, 100, 101, 103, 105, 107, 108];
    const g2 = await notesOf(voice(sr, lo.map((m) => [m, 0.4, 0.2])), sr), g3 = await notesOf(voice(sr, hi.map((m) => [m, 0.3, 0.2]), { maxH: 1, plain: true, breath: 0.02 }), sr);
    ok(g1.join() === sc.map((n) => n[0]).join() && g2.join() === lo.join() && g3.join() === hi.join(), `${sr / 1000} kHz scales: C2 to C6 (${g1.length} notes), C1 to C2 (${names(g2)}), C6 to C8 whistled (${names(g3)})`);
  }
  { const g = [names(await notesOf(voice(44100, [[28, 0.8, 0.2], [31, 0.8, 0.2]], { vib: 0.5 }), 44100)), names(await notesOf(voice(44100, [[96, 0.8, 0.2], [100, 0.8, 0.2]], { vib: 0.5, maxH: 1, plain: true }), 44100))];
    ok(g[0] === 'E1 G1' && g[1] === 'C7 E7', `Vibrato of half a semitone each way at both ends stays one note each: ${g.join(' / ')}`); }
  { const g = [names(await notesOf(voice(44100, [[33, 0.15, 0.2], [35, 0.15, 0.2], [36, 0.15, 0.2], [38, 0.15, 0.2]]), 44100)), names(await notesOf(voice(44100, [[28, 0.25, 0.2], [31, 0.25, 0.2], [33, 0.25, 0.2], [35, 0.25, 0.2]]), 44100))];
    ok(g[0] === 'A1 B1 C2 D2' && g[1] === 'E1 G1 A1 B1', `Quick low notes: 150 ms each from A1 (${g[0]}), 250 ms each from E1 (${g[1]})`); }
  // runs and leaps inside one continuous sound (10 ms moves, no breaks)
  const cont = (sr, steps, harm, tr = 0.01) => {
    const total = steps.reduce((a, s) => a + s[1], 0), n = Math.round(total * sr), x = new Float32Array(n + Math.round(0.2 * sr)), b = [];
    let acc = 0; for (const s of steps) { b.push([acc, acc + s[1], s[0]]); acc += s[1]; }
    let ph = 0, j = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr; while (j < b.length - 1 && t >= b[j][1]) j++;
      let m = b[j][2];
      if (j > 0 && t - b[j][0] < tr / 2) m = b[j - 1][2] + (m - b[j - 1][2]) * (0.5 + (t - b[j][0]) / tr);
      if (j < b.length - 1 && b[j][1] - t < tr / 2) m = m + (b[j + 1][2] - m) * (0.5 - (b[j][1] - t) / tr);
      ph += 2 * Math.PI * hz(m) / sr; let v = 0; (harm || [1, 0.3, 0.1]).forEach((h, k) => { v += h * Math.sin((k + 1) * ph); });
      x[i] = 0.2 * Math.min(1, t / 0.02, (total - t) / 0.02) * v;
    }
    return x;
  };
  for (const sr of [44100, 48000]) {
    const r1 = names(await notesOf(cont(sr, [[84, 0.4], [86, 0.08], [88, 0.08], [86, 0.08], [84, 0.4]]), sr)), r2 = names(await notesOf(cont(sr, [[96, 0.4], [98, 0.1], [100, 0.1], [98, 0.1], [96, 0.4]], [1]), sr));
    const r3 = names(await notesOf(cont(sr, [[28, 0.6], [88, 0.4], [28, 0.6]], null, 0.03), sr)), r4 = names(await notesOf(cont(sr, [[60, 0.4], [62, 0.08], [64, 0.08], [62, 0.08], [60, 0.4]]), sr));
    ok(r1 === 'C6 D6 E6 D6 C6' && r2 === 'C7 D7 E7 D7 C7' && r3 === 'E1 E6 E1' && r4 === 'C4 D4 E4 D4 C4',
      `${sr / 1000} kHz, inside one sound: an 80 ms run at C6 (${r1}), a 100 ms run at C7 (${r2}), a leap E1 to E6 and back (${r3}), and the middle-range run still (${r4})`);
  }

  // ---------- what must not become notes ----------
  { const sr = 44100, n = sr * 3, quiet = [];
    for (const lvl of [0.005, 0.05]) { const w = new Float32Array(n), r = new Float32Array(n); let p = 0; for (let i = 0; i < n; i++) { w[i] = lvl * (rnd() * 2 - 1); p = p * 0.995 + (rnd() * 2 - 1) * 0.1; r[i] = lvl * 4 * p; } quiet.push((await notesOf(w, sr)).length, (await notesOf(r, sr)).length); }
    quiet.push((await notesOf(new Float32Array(n), sr)).length);
    ok(quiet.every((c) => c === 0), 'Silence, white noise and low rumble give no notes'); }
  { const sr = 44100, n = sr * 4, got = [];
    for (const f of [50, 60]) for (const lvl of [0.003, 0.03]) {
      const v = voice(sr, [[60, 0.6, 0.2], [64, 0.6, 0.2], [67, 0.6, 0.2]]), y = new Float32Array(n);
      for (let i = 0; i < n; i++) y[i] = lvl * (Math.sin(2 * Math.PI * f * i / sr) + 0.3 * Math.sin(6 * Math.PI * f * i / sr)) + (i >= sr && i - sr < v.length ? v[i - sr] : 0);
      got.push(names(await notesOf(y, sr)));
    }
    ok(got.every((g) => g === 'C4 E4 G4'), `Mains hum (50 and 60 Hz, soft and loud) under the singing never becomes a note: ${got.join(' / ')}`); }
  { const g = await notesOf(voice(44100, [[31, 3, 0.2]]), 44100);
    ok(names(g) === 'G1', `One long low note alone (G1, 49 Hz) is a note, not hum (${names(g)})`); }

  // ---------- (SONG WRITERv15, from Vibe's review) no false low note from steady background sound ----------
  { // The singing benchmark's way of making a melody (tests/bench-singing.js render), with its noise generator, which
    // repeats every 419 samples: a 105 Hz buzz at the level of the background. After the last sung note the low
    // reading found a pitch in it and a false G#2 was added (35 of 120 "noise and drift" melodies at SEED=4242).
    const SR = 44100; let seed = 4242; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    const notes = [[66, 0.489], [63, 0.413], [62, 0.334], [66, 0.39], [64, 0.35], [68, 0.41]].map(([midi, dur]) => ({ midi, dur }));
    const o = { join: 'gap', gap: 0.1, vib: 0.0966, vibRate: 5.5, drift: -0.249, noise: 0.0466 };
    const starts = []; let T = 0; for (const nt of notes) { starts.push(T); T += nt.dur + o.gap; }
    const n = Math.round((T + 0.3) * SR), x = new Float32Array(n), vibPh = rnd() * 6.28; let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR; let k = starts.length - 1; while (k > 0 && t < starts[k]) k--;
      const nt = notes[k], u = t - starts[k]; if (u > nt.dur) { ph = 0; continue; }
      const m = nt.midi + o.vib * Math.sin(2 * Math.PI * o.vibRate * t + vibPh) + o.drift * (t / T);
      ph += 2 * Math.PI * 440 * Math.pow(2, (m - 69) / 12) / SR;
      x[i] = 0.25 * Math.min(1, u / 0.03, (nt.dur - u) / 0.03) * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph) + 0.15 * Math.sin(4 * ph));
    }
    for (let i = 0; i < n; i++) x[i] += (rnd() * 2 - 1) * o.noise;
    const off = await notesOf(x, SR), on = await notesOf(x, SR, { ornaments: true }), want = notes.map((nt) => nt.midi).join();
    ok(off.join() === want && on.join() === want, `A benchmark melody over its repeating background noise gets no false low note after its last note: ${names(off)} / with ornaments ${names(on)}`);
    // the live line over the same recording, kept as the app keeps it (ten readings a second of the last 8192 samples,
    // with a ten-second memory of quiet and loud levels): it names the sung notes, and nothing in the 0.1 s gaps or after
    // the last note (it flashed the buzz there as G#2 before)
    const lv = [], seen = [], ends = [];
    for (let end = 8192; end <= x.length; end += Math.round(SR / 10)) {
      const tail = x.subarray(end - 8192, end), tl = SC.tailLevel ? SC.tailLevel(tail, SR) : 0; lv.push(tl); if (lv.length > 100) lv.shift();
      const so = lv.slice().sort((p, q) => p - q), lp = SC.livePitch || (() => null), p = lp(tail, SR, lv.length >= 20 ? { background: so[Math.floor(so.length * 0.05)], loud: so[Math.floor(so.length * 0.95)] } : {});
      if (p) { seen.push(Math.round(p.midi)); ends.push(end / SR); }
    }
    const sung = new Set(notes.map((nt) => nt.midi));
    ok(seen.length > 15 && seen.every((m) => sung.has(m)) && notes.every((nt) => seen.includes(nt.midi)), `The live line over it names the sung notes only, never the buzz (${[...new Set(seen)].map(NAME).join(' ')})`);
  }
  { const sr = 44100, got = [];
    for (const kind of ['sine', 'harmonics']) for (const orn of [false, true]) {
      const v = voice(sr, [[60, 0.6, 0.2], [64, 0.6, 0.2], [67, 0.6, 0.2]]), y = new Float32Array(v.length + sr);
      for (let i = 0; i < y.length; i++) { const ph = 2 * Math.PI * 105 * i / sr; y[i] = 0.05 * (kind === 'sine' ? Math.sin(ph) : Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.33 * Math.sin(3 * ph)) + (i >= sr / 2 && i - sr / 2 < v.length ? v[i - sr / 2] : 0); }
      got.push(names(await notesOf(y, sr, { ornaments: orn })));
    }
    ok(got.every((g) => g === 'C4 E4 G4'), `A steady 105 Hz buzz (a sine, and one with harmonics) under C4 E4 G4 gives only the sung notes, with "Fast runs and ornaments" off and on: ${got.join(' / ')}`); }
  { const sr = 44100, got = [];
    for (const f of [50, 60]) { const y = new Float32Array(sr * 4); for (let i = 0; i < y.length; i++) { const ph = 2 * Math.PI * f * i / sr; y[i] = 0.01 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.33 * Math.sin(3 * ph)); } got.push((await notesOf(y, sr)).length); }
    ok(got.every((c) => c === 0), `A recording of nothing but mains hum (50 Hz, 60 Hz) gives no note (${got.join(', ')} notes)`); }
  { const sr = 44100, bad = []; let s2 = 0x1234567; const xs = () => { s2 ^= s2 << 13; s2 ^= s2 >>> 17; s2 ^= s2 << 5; return (s2 >>> 0) / 4294967296; };
    let ls = 4242; const lcg = () => ((ls = (ls * 1103515245 + 12345) >>> 0) / 4294967296);
    for (const bg of [xs, lcg]) for (const m of [43, 45, 46]) {
      const x = voice(sr, [[57, 0.5, 0.2], [m, 0.7, 0.024], [57, 0.5, 0.2]]); for (let i = 0; i < x.length; i++) x[i] += 0.005 * (bg() * 2 - 1);
      const g = names(await notesOf(x, sr)); if (g !== `A3 ${NAME(m)} A3`) bad.push(`${NAME(m)}: ${g}`);
    }
    ok(!bad.length, 'A quiet bass note in that same band (G2, A2, A#2 at 12 % of the phrase) over background noise is still kept' + (bad.length ? ': ' + bad.join('; ') : '')); }

  // ---------- the live line agrees with the analysis ----------
  for (const sr of [44100, 48000]) {
    const bad = [];
    for (let m = 24; m <= 108; m++) { const x = tone(sr, m, 0.8), end = Math.round(0.6 * sr), p = livePitch(x.subarray(end - 8192, end), sr); if (!p || Math.round(p.midi) !== m) bad.push(`${NAME(m)}→${p ? NAME(Math.round(p.midi)) : '-'}`); }
    const silent = livePitch(new Float32Array(8192), sr), noise = livePitch(Float32Array.from({ length: 8192 }, () => 0.05 * (rnd() * 2 - 1)), sr);
    ok(!!SC.livePitch && !bad.length && silent === null && noise === null, `${sr / 1000} kHz: the live line names every semitone C1 to C8 as the analysis does, and shows nothing for silence or noise` + (bad.length ? ': ' + bad.join(', ') : ''));
  }

  // ---------- bounded work ----------
  { const sr = 48000, notes = []; let m = 40; while (notes.reduce((a, x) => a + x[1] + 0.1, 0) < 240) { notes.push([m, 0.4, 0.2]); m = 36 + ((m - 36 + 7) % 50); }
    const x = voice(sr, notes), t0 = Date.now(), r = await SC.analyze(x, sr, {}), ms = Date.now() - t0;
    ok(r.notes.length === notes.length && ms < 60000, `A 4-minute recording at 48 kHz across C2 to C6: ${r.notes.length} of ${notes.length} notes in ${(ms / 1000).toFixed(1)} s`); }

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
