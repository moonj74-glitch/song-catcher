// Song Catcher (SONG WRITERv3): quick vocal runs, turns and brief octave flips sung inside one continuous
// sound, next to the things that must NOT become extra notes (vibrato, scoops, slides, tracking errors).
// The first two cases are GPT's reproductions of Penny's report: phase-continuous synthetic audio at
// 22,050 Hz, harmonics 1 / 0.3 / 0.1, amplitude 0.2, 10 ms pitch moves, one 20 ms fade at each end of the
// whole phrase, no gaps or volume dips between notes. Synthetic audio, not a real voice.
const SC = require('../song-catcher/detect.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const names = (r) => r.notes.map((n) => SC.midiName(n.midi)).join(' ');
const SR = 22050;
// steps: [[midi, seconds], ...]; o: tr (pitch move, s), vib (semitones each way), vibRate, midiAt(t, m)
function phrase(steps, o = {}) {
  const tr = o.tr == null ? 0.01 : o.tr, total = steps.reduce((a, s) => a + s[1], 0), n = Math.round(total * SR);
  const x = new Float32Array(n + Math.round(0.2 * SR)), bounds = [];
  let acc = 0; for (const s of steps) { bounds.push([acc, acc + s[1], s[0]]); acc += s[1]; }
  let ph = 0, j = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    while (j < bounds.length - 1 && t >= bounds[j][1]) j++;
    let m = bounds[j][2];
    if (j > 0 && t - bounds[j][0] < tr / 2) m = bounds[j - 1][2] + (m - bounds[j - 1][2]) * (0.5 + (t - bounds[j][0]) / tr);
    if (j < bounds.length - 1 && bounds[j][1] - t < tr / 2) m = m + (bounds[j + 1][2] - m) * (0.5 - (bounds[j][1] - t) / tr);
    if (o.vib) m += o.vib * Math.sin(2 * Math.PI * (o.vibRate || 5.5) * t);
    if (o.midiAt) m = o.midiAt(t, m);
    ph += 2 * Math.PI * 440 * Math.pow(2, (m - 69) / 12) / SR;
    const env = Math.min(1, t / 0.02, (total - t) / 0.02) * (o.ampAt ? o.ampAt(t) : 1);
    x[i] = 0.2 * env * (Math.sin(ph) + 0.3 * Math.sin(2 * ph) + 0.1 * Math.sin(3 * ph));
  }
  return x;
}
const both = async (steps, o) => { const x = phrase(steps, o); return [names(await SC.analyze(x, SR, {})), names(await SC.analyze(x, SR, { ornaments: true }))]; };
const run = (d) => [[60, 0.4], [62, d], [64, d], [62, d], [60, 0.4]];
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const wobble = (cents) => { const v = []; for (let i = 0; i < 400; i++) v.push((rnd() * 2 - 1) * cents / 100); return (t, m) => m + v[Math.floor(t / 0.01) % 400]; };

(async () => {
  // ---------- GPT's reproductions ----------
  let [d, o] = await both(run(0.08));
  ok(d === 'C4 D4 E4 D4 C4' && o === d, `Reproduction 1: a returning run C4 D4 E4 D4 C4 with 80 ms middle notes keeps every note (was one C4): ${d}`);
  const raw = await SC.measure(phrase(run(0.08)), SR, { voicing: 0.3, gate: 0.07 });
  const at = (s) => { let k = 0; while (k < raw.t.length - 1 && raw.t[k] < s) k++; return Math.round(raw.m[k]); };
  ok([0.2, 0.44, 0.52, 0.6, 0.84].map(at).join(' ') === '60 62 64 62 60', 'Reproduction 1: the pitch readings at the note centres were right all along (60 62 64 62 60): the fix is in turning readings into notes');
  [d, o] = await both([[60, 0.5], [72, 0.12], [60, 0.5]]);
  ok(o === 'C4 C5 C4' && d === 'C4', `Reproduction 2: a 120 ms jump up an octave and back is kept with "Fast runs and ornaments" (${o}); without it, it is still folded back as a possible misreading (${d}), as before`);
  [d, o] = await both([[60, 0.5], [72, 0.08], [60, 0.5]]);
  ok(o === 'C4 C5 C4' && d === 'C4', `An 80 ms octave flip: kept with the option (${o}), folded without it (${d})`);
  [d, o] = await both([[60, 0.5], [72, 0.2], [60, 0.5]]);
  ok(d === 'C4 C5 C4' && o === d, `A 200 ms octave jump was always kept, and still is (${d})`);

  // ---------- slower runs, other quick figures ----------
  for (const ms of [0.1, 0.12, 0.2]) { [d, o] = await both(run(ms)); ok(d === 'C4 D4 E4 D4 C4' && o === d, `The same run with ${ms * 1000} ms notes: ${d}`); }
  [d, o] = await both(run(0.06));
  ok(o === 'C4 D4 E4 D4 C4' && d === 'C4', `60 ms notes are below the usual limit (${d}); "Fast runs and ornaments" keeps them (${o})`);
  [d, o] = await both([[60, 0.4], [62, 0.08], [60, 0.08], [59, 0.08], [60, 0.4]]);
  ok(d === 'C4 D4 C4 B3 C4' && o === d, `A turn C D C B C at 80 ms a note: ${d}`);
  [d, o] = await both([[64, 0.4], [65, 0.08], [64, 0.08], [63, 0.08], [64, 0.4]]);
  ok(d === 'E4 F4 E4 D#4 E4' && o === d, `A turn by semitones E F E D# E: ${d}`);
  [d, o] = await both([[60, 0.4], [62, 0.08], [64, 0.08], [65, 0.08], [67, 0.08], [69, 0.08], [71, 0.4]]);
  ok(d === 'C4 D4 E4 F4 G4 A4 B4' && o === d, `A quick scale run up to a held note: ${d}`);
  [d, o] = await both(run(0.08), { tr: 0.03 });
  ok(d === 'C4 D4 E4 D4 C4' && o === d, `The run with slower 30 ms moves between notes: ${d}`);
  [d, o] = await both(run(0.08), { midiAt: wobble(10) });
  ok(d === 'C4 D4 E4 D4 C4' && o === d, `The run with a wobble of up to 10 cents in every reading: ${d}`);
  [d, o] = await both(run(0.08), { midiAt: wobble(20) });
  ok(o === 'C4 D4 E4 D4 C4', `With a 20 cent wobble the usual setting is not sure enough (${d}); "Fast runs and ornaments" keeps the run (${o})`);
  { const x = phrase(run(0.08)); for (let i = 0; i < x.length; i++) x[i] += (rnd() * 2 - 1) * 0.01;
    d = names(await SC.analyze(x, SR, {})); ok(d === 'C4 D4 E4 D4 C4', `The run with background noise: ${d}`); }

  // ---------- paired cases that must NOT gain notes ----------
  for (const [vib, rate] of [[0.5, 6.5], [0.7, 5.5], [1.0, 5.5]]) {
    [d, o] = await both([[60, 1.2]], { vib, vibRate: rate });
    ok(d === 'C4' && o === 'C4', `A held note with vibrato ${vib * 100} cents each way at ${rate} Hz stays one note, with or without the option (${d} / ${o})`);
  }
  [d, o] = await both([[60, 0.5], [64, 0.5], [62, 0.5], [67, 0.5]], { vib: 0.7, tr: 0.05 });
  ok(d === 'C4 E4 D4 G4' && o === d, `A legato tune with wide vibrato: one note each (${d})`);
  { const scoop = (t, m) => { for (const s0 of [0, 0.45, 0.9]) if (t >= s0 && t < s0 + 0.15) return m - 2 * (1 - (t - s0) / 0.15); return m; };
    const dips = (t) => [0.45, 0.9].reduce((a, s0) => a * (1 - 0.9 * Math.exp(-(((t - s0) / 0.025) ** 2))), 1);
    [d, o] = await both([[60, 0.45], [64, 0.45], [62, 0.45]], { midiAt: scoop, ampAt: dips });
    ok(d === 'C4 E4 D4' && o === d, `Scooping a whole step up into each freshly sung note: still one note each (${d})`); }
  [d, o] = await both([[60, 0.4], [64, 0.4]], { tr: 0.3 });
  ok(d === 'C4 E4' && o === d, `A 300 ms slide from C to E gives the two notes, not C C# D D# E (${d})`);
  [d, o] = await both([[60, 0.5], [62, 0.5]], { tr: 0.6 });
  ok(d === 'C4 D4' && o === d, `A slow 600 ms slide up a whole step: two notes (${d})`);
  [d, o] = await both([[60, 0.6], [72, 0.6]], { tr: 1.0 });
  ok(d.split(' ').length <= 2 && o === d, `A one-second siren up an octave never gets a note for each semitone it passes (${d}, as before)`);
  [d, o] = await both([[57, 0.5], [69, 0.12], [57, 0.58]]);
  ok(d === 'A3' && o === 'A3 A4 A3', `The cost of the option, said plainly: a 120 ms octave misreading inside a held note looks the same as a sung flip, so it is folded only without the option (${d} / ${o})`);
  { // (from Vibe's review) an upper-register flip, 44.1 kHz with an instant jump: the main step already cuts it off as its
    // own piece, and the option must still keep it (it failed before: the steadiness check wanted a move inside the piece)
    const SR2 = 44100, flip = (lo, dur) => { const steps = [[lo, 0.5], [lo + 12, dur], [lo, 0.5]], tot = 0.5 + dur + 0.5, x = new Float32Array(Math.round((tot + 0.3) * SR2)); let ph = 0;
      for (let i = 0; i < Math.round(tot * SR2); i++) { const t = i / SR2, mm = t < 0.5 ? lo : t < 0.5 + dur ? lo + 12 : lo; ph += 2 * Math.PI * 440 * Math.pow(2, (mm - 69) / 12) / SR2;
        x[i] = 0.25 * Math.min(1, t / 0.03, (tot - t) / 0.03) * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph) + 0.15 * Math.sin(4 * ph)); }
      return x; };
    const got = []; for (const [lo, dur] of [[81, 0.12], [72, 0.12], [81, 0.2]]) { const x = flip(lo, dur); got.push([names(await SC.analyze(x, SR2, {})), names(await SC.analyze(x, SR2, { ornaments: true }))]); }
    ok(got[0][1] === 'A5 A6 A5' && got[1][1] === 'C5 C6 C5' && got[2][1] === 'A5 A6 A5' && got.every((g) => g[0].split(' ').length === 1),
      `Upper-register octave flips (A5 to A6 and C5 to C6, 120 and 200 ms, instant jump at 44.1 kHz) are kept with the option (${got.map((g) => g[1]).join(' / ')}) and folded without it, as before`); }
  [d, o] = await both([[52, 0.1], [64, 0.6]]);
  const [d2, o2] = await both([[62, 0.6], [74, 0.1]]);
  ok(d === 'E4' && o === 'E4' && d2 === 'D4' && o2 === 'D4', 'An octave misreading at the start or end of a note is folded in either way');

  // ---------- bounded work ----------
  { const steps = []; for (let k = 0; k < 120; k++) steps.push([60 + (k % 5) * 2, 0.08], [60, 0.3]);
    const x = phrase(steps, { vib: 0.3 }), t0 = Date.now(); const r = await SC.analyze(x, SR, { ornaments: true }), ms = Date.now() - t0;
    ok(r.notes.length > 0 && ms < 20000, `A 46-second phrase full of runs, with vibrato, is analysed in ${ms} ms (${r.notes.length} notes)`); }

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
