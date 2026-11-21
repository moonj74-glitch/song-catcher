// Centre focus (SC.centreFocus): the first step toward splitting a full song's voice from its accompaniment.
// Synthetic stereo only: a melody mixed to the centre over louder accompaniment panned to the sides. Not a real song.
const SC = require('../song-catcher/detect.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const names = (r) => r.notes.map((n) => SC.midiName(n.midi)).join(' ');
const SR = 22050, hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
// notes: [[midi, start, end], ...]; a voice-like tone with three harmonics and 20 ms fades
function tones(notes, len, amp) {
  const x = new Float32Array(Math.round(len * SR));
  for (const [m, a, b] of notes) {
    const f = hz(m);
    for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) {
      const t = i / SR, env = Math.min(1, (t - a) / 0.02, (b - t) / 0.02), ph = 2 * Math.PI * f * t;
      x[i] += amp * env * (Math.sin(ph) + 0.3 * Math.sin(2 * ph) + 0.1 * Math.sin(3 * ph));
    }
  }
  return x;
}
const melody = [60, 62, 64, 65, 67, 64, 60], want = melody.map(SC.midiName).join(' ');
const voice = tones(melody.map((m, i) => [m, 0.1 + i * 0.45, 0.5 + i * 0.45]), 3.6, 0.2);
// accompaniment: held chord tones, louder than the voice, one set hard left and one hard right. The two sides share no
// pitch or harmonic: a tone both sides double (A2's octave left, A3 right) is centre to this method and stays in.
const left = tones([[45, 0, 1.8], [52, 0, 1.8], [41, 1.8, 3.6], [48, 1.8, 3.6]], 3.6, 0.3);
const right = tones([[49, 0, 1.8], [56, 0, 1.8], [56, 1.8, 3.6], [63, 1.8, 3.6]], 3.6, 0.3);
const L = voice.map((v, i) => v + left[i]), R = voice.map((v, i) => v + right[i]);
const L0 = L.slice(), R0 = R.slice();

(async () => {
  const mixed = names(await SC.analyze(SC.mixToMono([L, R]), SR, {}));
  const focused = names(await SC.analyze(SC.centreFocus(L, R), SR, {}));
  ok(mixed !== want, `Without centre focus the accompaniment gets in the way: ${mixed}`);
  ok(focused === want, `With centre focus the centred melody is found: ${focused}`);
  ok(L.every((v, i) => v === L0[i]) && R.every((v, i) => v === R0[i]), 'The original channels are never changed');

  const same = SC.centreFocus(voice, voice);
  let err = 0; for (let i = 0; i < voice.length; i++) err = Math.max(err, Math.abs(same[i] - voice[i]));
  ok(err < 1e-6, `Audio that is the same in both channels comes back unchanged (largest difference ${err.toExponential(1)})`);
  const sides = SC.centreFocus(left, right);
  let e = 0, e0 = 0; for (let i = 0; i < sides.length; i++) { e += sides[i] * sides[i]; e0 += (left[i] + right[i]) * (left[i] + right[i]) / 4; }
  ok(e < 0.01 * e0, `Accompaniment only at the sides is almost all removed (${(100 * e / e0).toFixed(2)} % of its energy left)`);
  const odd = SC.centreFocus(new Float32Array(1000).fill(0.1), new Float32Array(1000).fill(0.1));
  ok(odd.length === 1000 && Math.abs(odd[500] - 0.1) < 1e-6, 'A clip shorter than one analysis piece still comes back whole');
  const t0 = performance.now(), long = new Float32Array(SR * 60), out = SC.centreFocus(long, long);
  ok(out.length === long.length, `A minute of audio takes ${Math.round(performance.now() - t0)} ms (no time limit: the PC may be busy)`);

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
