// Song Catcher 0.6.0: the guitar tuner's logic, with synthetic plucked-string tones at known
// frequencies (not a real guitar or phone microphone: those still need testing on the device).
const T = require('../song-catcher/tuner.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const SR = 48000, FRAME = 4096, HOP = 2048;

// A plucked string: harmonics that fade (higher ones faster), slightly stretched as on real strings.
function pluck(freq, secs, o = {}) {
  const n = Math.round(secs * SR), x = new Float32Array(n);
  const amps = o.amps || [1, 0.6, 0.45, 0.3, 0.22, 0.15, 0.1, 0.07];
  const B = 0.00008;
  let seed = 7; const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let v = 0;
    amps.forEach((a, k) => { const h = k + 1; v += a * Math.exp(-t * (0.8 + 0.5 * h)) * Math.sin(2 * Math.PI * freq * h * Math.sqrt(1 + B * h * h) * t); });
    x[i] = (o.level || 0.3) * v * Math.min(1, t / 0.005) + (o.noise || 0) * rnd();
  }
  return x;
}
// Runs a sound through the tuner as the screen does: a reading every HOP samples.
function run(x, target, steady) {
  const st = steady || new T.Steady(), out = [];
  for (let off = 0; off + FRAME <= x.length; off += HOP) {
    const p = T.detect(x.subarray(off, off + FRAME), SR);
    const s = st.push(T.reading(p, target), (off / SR) * 1000);
    out.push({ t: off / SR, p, s });
  }
  return out;
}
const cents = (f, ref) => 1200 * Math.log2(f / ref);

// 1. Each open string of standard tuning, exactly in tune
const strings = [40, 45, 50, 55, 59, 64];
for (const m of strings) {
  const f = T.freqOf(m), r = run(pluck(f, 2), null);
  const last = r[r.length - 1].s, mid = r[Math.floor(r.length / 2)].s;
  ok(last && last.name === T.noteName(m) && last.octave === T.octave(m) && Math.abs(last.cents) <= 1.5 && last.inTune,
    `Open ${T.noteName(m)}${T.octave(m)} string (${f.toFixed(2)} Hz): reads ${last && last.name + last.octave} ${last && last.cents} cents, in tune: ${last && last.inTune}${mid ? '' : ''}`);
}

// 2. Out of tune by a known amount: the right direction and size
for (const [m, c] of [[45, 12], [50, -20], [64, 6], [40, -35]]) {
  const f = T.freqOf(m) * Math.pow(2, c / 1200), r = run(pluck(f, 2), null), s = r[r.length - 1].s;
  ok(s && s.name === T.noteName(m) && Math.abs(s.cents - c) <= 1.5 && !s.inTune && s.direction === (c > 0 ? 'tune down' : 'tune up'),
    `${T.noteName(m)}${T.octave(m)} ${c > 0 ? '+' : ''}${c} cents reads ${s && s.cents} cents and says "${s && s.direction}"`);
}

// 3. A low E whose fundamental is weak (phone microphones barely pick up 82 Hz)
let r = run(pluck(T.freqOf(40), 2, { amps: [0.08, 1, 0.6, 0.4, 0.25, 0.15] }), null);
let s = r[r.length - 1].s;
ok(s && s.name === 'E' && Math.abs(s.cents) <= 2, `Low E with a weak fundamental still reads E (${s && s.name + s.octave}, ${s && s.cents} cents)`);
r = run(pluck(T.freqOf(40), 2, { amps: [0.08, 1, 0.6, 0.4, 0.25, 0.15] }), 40);
s = r[r.length - 1].s;
ok(s && s.midi === 40 && Math.abs(s.cents) <= 2, `...and with the low E string chosen it reads that string (${s && s.cents} cents${s && s.octaveFolded ? ', octave folded back' : ''})`);

// 4. Too weak, or only noise: no reading rather than a wrong one
r = run(pluck(110, 1.5, { level: 0.0015, noise: 0.0005 }), null);
ok(r.every((x) => !x.s), 'A very faint sound gives no reading');
const noise = new Float32Array(SR); let seed = 3;
for (let i = 0; i < noise.length; i++) noise[i] = (((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296) * 2 - 1) * 0.05;
r = run(noise, null);
ok(r.every((x) => !x.s), 'Background noise alone gives no reading');
r = run(pluck(T.freqOf(55), 2, { noise: 0.01 }), null);
s = r[r.length - 1].s;
ok(s && s.name === 'G' && Math.abs(s.cents) <= 2, `A G string with background noise still reads G (${s && s.cents} cents)`);
ok(s && s.faint, 'As that string fades into the noise, the tuner says the sound is faint instead of showing jumpy cents');

// 5. Changing strings: the display moves to the new note without showing anything in between
const both = new Float32Array(SR * 3);
both.set(pluck(T.freqOf(45), 1.5), 0); both.set(pluck(T.freqOf(50), 1.5), Math.round(1.5 * SR));
r = run(both, null);
const names = [...new Set(r.filter((x) => x.s).map((x) => x.s.name + x.s.octave))];
ok(names.join(' ') === 'A2 D3', `From the A string to the D string shows only A2 then D3 (${names.join(' ')})`);
const switchAt = r.find((x) => x.s && x.s.name === 'D');
ok(switchAt && switchAt.t - 1.5 < 0.3, `...switching within ${switchAt ? Math.round((switchAt.t - 1.5) * 1000) : '?'} ms of the new pluck`);

// 6. A brief octave misreading does not flip the display
const st = new T.Steady();
let t = 0, flipped = false;
for (let i = 0; i < 30; i++) {
  const octave = i === 12 || i === 13 || i === 14;
  const shown = st.push({ midi: octave ? 52 : 40, cents: 1 }, (t += 43));
  if (shown && shown.midi === 52) flipped = true;
}
ok(!flipped, 'Three readings an octave off in a row do not change the note shown');

// 7. "In tune" needs a steady hold, and does not flicker off with small wobbles
const st2 = new T.Steady();
let firstIn = null; t = 0;
for (let i = 0; i < 20; i++) { const x = st2.push({ midi: 45, cents: (i % 2 ? 2 : -2) }, (t += 43)); if (x.inTune && firstIn == null) firstIn = t; }
ok(firstIn >= 400, `"In tune" appears only after a steady 0.4 s (at ${firstIn} ms)`);
let stayed = true;
for (let i = 0; i < 10; i++) { const x = st2.push({ midi: 45, cents: i % 2 ? 5 : -5 }, (t += 43)); if (!x.inTune) stayed = false; }
ok(stayed, 'Once in tune, wobbles of 5 cents do not make it flicker off');
let out = false;
for (let i = 0; i < 6; i++) { const x = st2.push({ midi: 45, cents: 12 }, (t += 43)); if (!x.inTune) out = true; }
ok(out, 'Going clearly off (12 cents) turns "in tune" off again');

// 8. With a string chosen, a far-off string reads as far off in the right direction
s = run(pluck(T.freqOf(45), 1.5), 40).pop().s;
ok(s && s.midi === 40 && Math.round(s.cents) === 500 && s.direction === 'tune down', `Playing A with the low E string chosen reads +500 cents, "tune down" (${s && s.cents})`);

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
