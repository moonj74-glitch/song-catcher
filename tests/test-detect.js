// Melody detection on controlled synthetic recordings, through the same SC.analyze the app uses.
// Shows where "?" in the tab came from: not from clean singing, which is detected exactly in every
// register below, but from stray sounds far from the tune (here a low 62 Hz hum before singing).
const assert = require('assert');
const SC = require('../song-catcher/detect.js');
const SR = 44100;
let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function tone(out, t0, dur, midi, amps, gain, hp) {
  const f0 = 440 * Math.pow(2, (midi - 69) / 12), n = Math.floor(dur * SR), st = Math.floor(t0 * SR);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    ph += 2 * Math.PI * f0 * (1 + 0.004 * Math.sin(2 * Math.PI * 5.5 * i / SR)) / SR;
    const env = Math.min(1, i / (0.03 * SR)) * Math.min(1, (n - i) / (0.05 * SR));
    let s = 0;
    amps.forEach((a, h) => { const fh = f0 * (h + 1); if (fh < 10000 && fh >= (hp || 0)) s += a * Math.sin((h + 1) * ph); });
    out[st + i] += gain * env * s;
  }
}
function melody(midis, amps, o) {
  o = o || {};
  const x = new Float32Array(Math.ceil(SR * (midis.length * 0.51 + 1)));
  midis.forEach((m, i) => tone(x, 0.25 + i * 0.51, 0.45, m, amps, 0.25, o.hp));
  if (o.noise) { const r = rng(5); for (let i = 0; i < x.length; i++) x[i] += (r() * 2 - 1) * o.noise; }
  return x;
}
const TUNE = [0, 2, 4, 5, 7, 7, 9, 7, 5, 4, 2, 0];
const VOICE = [1, 0.5, 0.33, 0.25, 0.2, 0.15];
(async () => {
  for (const [label, base, amps, o] of [
    ['low male voice', 43, VOICE], ['male voice through a phone high-pass (150 Hz)', 45, VOICE, { hp: 150 }],
    ['male hum with a weak fundamental', 48, [0.25, 1, 0.6, 0.3]], ['female voice with background noise', 60, VOICE, { noise: 0.05 }],
    ['child voice', 67, VOICE], ['whistle', 84, [1]],
  ]) {
    await check('Detected exactly, and the tab places every note unmoved: ' + label, async () => {
      const truth = TUNE.map((d) => base + d);
      const r = await SC.analyze(melody(truth, amps, o), SR, { sensitivity: 0.5 });
      assert.deepEqual(r.notes.map((n) => n.midi), truth);
      const ms = r.notes.map((n) => n.midi), k = SC.chooseOctaveShift(ms), plan = SC.tabPlan(ms, k);
      assert.ok(plan.frets.every(Boolean) && plan.moved.every((d) => d === 0));
    });
  }
  await check('Reproduction: a low hum before singing gave "?"; now it is shown moved and flagged as a possible stray sound', async () => {
    const tune = [62, 64, 66, 67, 69, 71, 72, 74, 72, 69, 67, 62];
    const x = new Float32Array(SR * 9);
    tone(x, 0.2, 0.6, 35, [1, 0.6, 0.3], 0.2); // B1, about 62 Hz
    tune.forEach((m, i) => tone(x, 1.2 + i * 0.5, 0.44, m, [1, 0.5, 0.33, 0.25], 0.25));
    const r = await SC.analyze(x, SR, { sensitivity: 0.5 });
    const ms = r.notes.map((n) => n.midi);
    assert.equal(ms[0], 35, 'the hum is detected as a note');
    assert.deepEqual(ms.slice(1), tune, 'the tune itself is exact');
    const k = SC.chooseOctaveShift(ms);
    assert.ok(SC.fingerTab(ms.map((m) => m + 12 * k)).some((p) => !p), 'before: the tab had a ?');
    const plan = SC.tabPlan(ms, k);
    assert.ok(plan.frets.every(Boolean), 'after: every note has a position');
    assert.notEqual(plan.moved[0], 0);
    assert.deepEqual(SC.strayNotes(r.notes), [0], 'the hum is flagged as a possible stray sound');
  });
  console.log(count + ' detection checks: ALL PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
