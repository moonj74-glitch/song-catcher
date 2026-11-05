// Pure Node checks of melody detection and guitar fingering, on synthetic recordings made here
// (harmonic "voice" tones with vibrato, hum, buzz, breath and creak). No browser, no real audio.
const assert = require('assert');
const SC = require('../song-catcher/detect.js');

const SR = 44100;
let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
function voice(out, t0, dur, midi, amp = 0.3, vib = 0.35) {
  let ph = 0;
  const n = Math.round(dur * SR), s0 = Math.round(t0 * SR);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * hz(midi + vib * Math.sin(2 * Math.PI * 5.5 * t))) / SR;
    let v = 0;
    for (let h = 1; h <= 8; h++) v += Math.sin(h * ph) / (h * h * 0.6 + 0.4);
    out[s0 + i] += amp * Math.min(1, t / 0.03, (dur - t) / 0.05) * v * 0.5;
  }
}
const hum = (out, amp, f) => { for (let i = 0; i < out.length; i++) out[i] += amp * Math.sin((2 * Math.PI * f * i) / SR); };
function buzz(out, amp) { hum(out, amp, 60); hum(out, amp * 0.6, 120); hum(out, amp * 0.3, 180); }
function breath(out, t0, dur, amp, R) { const n = Math.round(dur * SR), s0 = Math.round(t0 * SR); let p = 0; for (let i = 0; i < n; i++) { const w = R() * 2 - 1; out[s0 + i] += amp * (w - p); p = w; } }
function creak(out, t0, dur, f0, amp, R) {
  const n = Math.round(dur * SR), s0 = Math.round(t0 * SR);
  for (let i = 0, next = 0; i < n; i++) {
    if (i < next) continue;
    next = i + Math.round(SR / (f0 * (0.85 + 0.3 * R())));
    for (let k = 0; k < 400 && i + k < n; k++) out[s0 + i + k] += amp * Math.exp(-k / 60) * Math.sin((2 * Math.PI * 600 * k) / SR);
  }
}
function melody(out, notes, start = 0.3, len = 0.42, gap = 0.08, amp = 0.3) {
  notes.forEach((m, i) => voice(out, start + i * (len + gap), len, m, amp));
}
async function analyze(build, seconds = 8) {
  const x = new Float32Array(Math.round(seconds * SR));
  build(x, rng(7));
  const r = await SC.analyze(x, SR, {});
  const midis = r.notes.map((n) => n.midi);
  const k = SC.chooseOctaveShift(midis);
  const frets = SC.fingerTab(midis.map((m) => m + 12 * k));
  return { r, midis, k, unplayable: frets.filter((p) => !p).length };
}

const LOW = [45, 47, 48, 50, 52, 50, 48, 47, 45, 52, 55, 57]; // A2..A3
const HIGH = [72, 74, 76, 77, 79, 77, 76, 74, 72, 76, 79, 81]; // C5..A5

(async () => {
  // ---- detection: the melody, and nothing else
  for (const [name, notes, k] of [['a low male melody', LOW, 0], ['a high female melody', HIGH, -1],
    ['a whistled melody', [88, 90, 91, 93, 95, 96, 98, 96, 95, 93, 91, 100], -2]]) {
    await check(`Detects ${name} note for note and places every note on the guitar`, async () => {
      const a = await analyze((x) => melody(x, notes));
      assert.deepStrictEqual(a.midis, notes);
      assert.strictEqual(a.k, k);
      assert.strictEqual(a.unplayable, 0);
    });
  }

  // ---- the reported "?" fingering: background hum read as notes
  await check('60 Hz mains hum in the pauses is not read as notes (was two unplayable B1 notes)', async () => {
    const a = await analyze((x) => { melody(x, HIGH); hum(x, 0.03, 60); });
    assert.deepStrictEqual(a.midis, HIGH);
    assert.strictEqual(a.unplayable, 0);
    assert.deepStrictEqual(a.r.background, { hz: 60, mains: true });
  });
  await check('Hum with 120 and 180 Hz buzz, under a low and a high voice, adds no notes', async () => {
    for (const notes of [LOW, HIGH]) {
      const a = await analyze((x) => { melody(x, notes); buzz(x, 0.02); });
      assert.deepStrictEqual(a.midis, notes);
      assert.strictEqual(a.unplayable, 0);
    }
  });
  await check('A steady appliance tone heard in every pause is ignored', async () => {
    const a = await analyze((x) => { melody(x, HIGH, 0.3, 0.35, 0.15); hum(x, 0.03, 230); });
    assert.deepStrictEqual(a.midis, HIGH);
  });
  await check('Hum under soft singing is ignored and the soft notes are kept', async () => {
    const a = await analyze((x) => { melody(x, HIGH, 0.3, 0.42, 0.08, 0.08); hum(x, 0.01, 60); });
    assert.deepStrictEqual(a.midis, HIGH);
  });
  await check('No background is reported for a clean recording', async () => {
    const a = await analyze((x) => melody(x, LOW));
    assert.strictEqual(a.r.background, null);
  });

  // ---- what must never be removed
  await check('Soft, perfectly steady sung notes at one pitch are kept (they swell and fade)', async () => {
    const notes = [52, 57, 55, 57, 52, 57, 55, 57];
    const a = await analyze((x) => notes.forEach((m, i) => voice(x, 0.3 + i * 0.6, 0.5, m, m === 57 ? 0.06 : 0.3, m === 57 ? 0 : 0.35)));
    assert.deepStrictEqual(a.midis, notes);
  });
  await check('A soft, steady whistled note between loud ones is kept', async () => {
    const a = await analyze((x) => { [88, 91, 93].forEach((m, i) => voice(x, 0.3 + i * 0.6, 0.5, m)); voice(x, 2.2, 1.2, 95, 0.06, 0); voice(x, 3.6, 0.5, 91); });
    assert.deepStrictEqual(a.midis, [88, 91, 93, 95, 91]);
  });
  await check('A melody sung on the hum’s own pitch (B2 over 120 Hz hum) keeps every note', async () => {
    const notes = [47, 47, 50, 47, 52, 47];
    const a = await analyze((x) => { melody(x, notes); hum(x, 0.02, 120); });
    assert.deepStrictEqual(a.midis, notes);
  });
  await check('Breath noise and a creaky low tail add no notes', async () => {
    const a = await analyze((x, R) => { melody(x, LOW); breath(x, 2.85, 0.12, 0.15, R); creak(x, 6.3, 0.45, 55, 0.25, R); });
    assert.deepStrictEqual(a.midis, LOW);
  });

  // ---- fingering and the explanation of "?"
  await check('Every fingering plays the right pitch within 15 frets, and only out-of-range notes are "?"', async () => {
    const midis = [];
    for (let m = 30; m <= 90; m++) midis.push(m);
    const frets = SC.fingerTab(midis);
    midis.forEach((m, i) => {
      const p = frets[i];
      if (m < 40 || m > 79) assert.strictEqual(p, null, SC.midiName(m));
      else { assert.ok(p, SC.midiName(m)); assert.strictEqual(SC.STANDARD_TUNING[p.s] + p.f, m); assert.ok(p.f >= 0 && p.f <= 15); }
    });
    const tab = SC.textTab(midis.map((m) => ({ midi: m })), frets, 0);
    assert.strictEqual((tab.match(/\?/g) || []).length, midis.filter((m) => m < 40 || m > 79).length);
  });
  await check('The guidance suggests only an octave setting that leaves fewer notes out', async () => {
    const r = SC.tabRange(HIGH, 0);                      // A5 is above the guitar as sung
    assert.deepStrictEqual(r.out, [11]);
    assert.deepStrictEqual(r.better[0], { k: -1, out: 0 });
    const stray = SC.tabRange([35].concat(HIGH, [35]), -1);  // hum-like B1 notes around a high melody
    assert.deepStrictEqual(stray.out, [0, 13]);
    assert.deepStrictEqual(stray.better, []);             // "one octave higher" would push out all 12 sung notes
    assert.deepStrictEqual(stray.others, [1, 2]);         // (the old guidance suggested this)
    assert.deepStrictEqual(stray.stray, [0, 13]);         // and they are named as likely not sung
    assert.deepStrictEqual(SC.tabRange(HIGH, -1), { out: [], low: 52, high: 91, others: [], better: [], stray: [] });
  });
  await check('The automatic octave setting places a whole sung range when one exists', async () => {
    assert.strictEqual(SC.chooseOctaveShift(LOW), 0);
    assert.strictEqual(SC.chooseOctaveShift(HIGH), -1);
    assert.strictEqual(SC.chooseOctaveShift([33, 35, 36, 38]), 1);   // a deep bass line
    assert.strictEqual(SC.chooseOctaveShift([]), 0);
  });

  console.log(`${count} detection and fingering checks: ALL PASSED`);
})().catch((e) => { console.error('FAIL ', e && e.stack || e); process.exit(1); });
