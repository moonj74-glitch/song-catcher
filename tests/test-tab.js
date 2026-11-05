// Why sung melodies showed "?" where a guitar fingering belongs, and the correction (0.6.6).
// Pure Node: synthetic voices from real-voice.js, no browser, no recordings of real people.
const assert = require('assert');
const SC = require('../song-catcher/detect.js');
const V = require('./real-voice.js');
const { SR } = V;

let count = 0, fails = 0;
async function check(name, fn) {
  try { await fn(); count++; console.log('PASS  ' + name); } catch (e) { fails++; console.log('FAIL  ' + name + '\n      ' + (e && e.message)); }
}
const names = (midis) => midis.map(SC.midiName).join(' ');
// What the tab shows for a set of notes at the automatic octave setting.
function tab(midis) {
  const k = SC.chooseOctaveShift(midis), frets = SC.fingerTab(midis.map((m) => m + 12 * k));
  return { k, frets, unplayable: frets.filter((p) => !p).length };
}
async function notesOf(x) { const r = await SC.analyze(x, SR, {}); return { midis: r.notes.map((n) => n.midi), hum: r.hum }; }
// The analysis exactly as it ran before 0.6.6, without the hum filter, to show the cause.
async function notesWithoutHumFilter(x) {
  const y = SC.resample(x, SR, SC.ANALYSIS_RATE);
  const meas = await SC.measure(y, SC.ANALYSIS_RATE, { voicing: 0.18 + 0.5 * 0.24, gate: 0.11 - 0.5 * 0.08 });
  return SC.segment(meas, {}).notes.map((n) => n.midi);
}

const mary = (shift) => V.MARY.map((m) => m + shift);
const BARITONE = mary(-12), BASS = mary(-17), SOPRANO = mary(12), WHISTLE = mary(24);
const voices = {
  baritone: () => V.sing(V.melody(BARITONE)),
  'bass on a phone (low cut)': () => V.sing(V.melody(BASS), { hp: 180 }),
  soprano: () => V.sing(V.melody(SOPRANO), { formants: [800, 1150, 2900] }),
  whistle: () => V.sing(V.melody(WHISTLE), { formants: [], tilt: 4, vib: 0.08 }),
};
const sungAs = { baritone: BARITONE, 'bass on a phone (low cut)': BASS, soprano: SOPRANO, whistle: WHISTLE };
const autoOctave = { baritone: 0, 'bass on a phone (low cut)': 0, soprano: -1, whistle: -2 };

(async () => {
  // 1. Clean singing in every register: right notes, right octave, nothing unplayable, no hum found.
  for (const [who, make] of Object.entries(voices)) {
    await check(`Clean ${who}: every note right, octave ${autoOctave[who]}, no ? marks`, async () => {
      const r = await notesOf(make());
      assert.equal(names(r.midis), names(sungAs[who]));
      assert.equal(r.hum, 0, 'no hum should be found in a clean recording');
      const t = tab(r.midis);
      assert.equal(t.k, autoOctave[who]); assert.equal(t.unplayable, 0);
    });
  }

  // 2. The cause: mains hum in the pauses is read as a low note (60 Hz = B1, below the low E).
  await check('Cause: quiet 60 Hz hum (23 dB under the voice) made B1 notes and moved the tab up an octave', async () => {
    const x = V.hum(V.sing(V.melody(BARITONE), { tail: 1 }), 60, 0.012);
    const before = await notesWithoutHumFilter(x);
    assert.ok(before.some((m) => m < 40), 'without the filter a note below E2 appears: ' + names(before));
    assert.equal(tab(before).k, 1, 'and the whole tab moves an octave up');
    const after = await notesOf(x);
    assert.equal(names(after.midis), names(BARITONE)); assert.equal(after.hum, 60); assert.equal(tab(after.midis).k, 0);
  });
  await check('Cause: 60 Hz hum (21 dB under the voice) under a soprano left two ? marks; now none', async () => {
    const x = V.hum(V.sing(V.melody(SOPRANO), { formants: [800, 1150, 2900], lead: 0.6, tail: 1 }), 60, 0.02);
    const before = await notesWithoutHumFilter(x);
    assert.ok(tab(before).unplayable > 0, 'before: ' + names(before));
    const after = await notesOf(x);
    assert.equal(names(after.midis), names(SOPRANO)); assert.equal(tab(after.midis).unplayable, 0);
  });
  await check('Cause: under a whistle the hum notes were ? marks; now none', async () => {
    const x = V.hum(voices.whistle(), 60, 0.01);
    const before = await notesWithoutHumFilter(x);
    assert.ok(tab(before).unplayable > 0, 'before: ' + names(before));
    const after = await notesOf(x);
    assert.equal(names(after.midis), names(WHISTLE)); assert.equal(tab(after.midis).unplayable, 0);
  });
  await check('Cause: louder hum (13 dB under the voice) pulled sung notes an octave down; now right', async () => {
    const x = V.hum(V.sing(V.melody(BARITONE), { tail: 1 }), 60, 0.04);
    const before = await notesWithoutHumFilter(x);
    const low = before.filter((m) => BARITONE.includes(m + 12)).length;
    assert.ok(low >= 10, `before, ${low} notes were an octave low: ` + names(before));
    assert.equal(names((await notesOf(x)).midis), names(BARITONE));
  });

  // 3. Hum of every common kind is removed.
  const humCases = [
    ['50 Hz hum, loud (7 dB under the voice), with a sung D3 next to its 150 Hz overtone', () => V.hum(V.sing(V.melody(BARITONE), { tail: 1 }), 50, 0.08), BARITONE, 50],
    ['60.2 Hz hum (a mains frequency slightly off)', () => V.hum(V.sing(V.melody(SOPRANO), { formants: [800, 1150, 2900], lead: 0.6, tail: 1 }), 60.2, 0.015), SOPRANO, 60],
    ['49.8 Hz hum with five overtones', () => V.hum(V.sing(V.melody(BARITONE), { lead: 0.6, tail: 1 }), 49.8, 0.03, [1, 0.5, 0.5, 0.2, 0.3]), BARITONE, 50],
    ['120 Hz buzz with no 60 Hz (from a rectifier)', () => V.hum(V.sing(V.melody(BARITONE), { lead: 0.6, tail: 1 }), 60, 0.03, [0, 1, 0, 0.5]), BARITONE, 60],
    ['bass voice on a phone with 60 Hz hum', () => V.hum(V.sing(V.melody(BASS), { hp: 180, lead: 0.6, tail: 1 }), 60, 0.03), BASS, 60],
  ];
  for (const [label, make, expect, base] of humCases) {
    await check('Hum removed: ' + label, async () => {
      const r = await notesOf(make());
      assert.equal(names(r.midis), names(expect)); assert.equal(r.hum, base); assert.equal(tab(r.midis).unplayable, 0);
    });
  }

  // 4. No false alarms: only a steady mains hum is removed.
  await check('No hum is found in white noise, in silence, or in a voice that keeps returning to about 120 Hz', async () => {
    const rnd = (() => { let s = 5; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
    const noise = new Float32Array(SR * 6).map(() => 0.05 * (rnd() - 0.5));
    assert.equal(SC.findHum(SC.resample(noise, SR, SC.ANALYSIS_RATE), SC.ANALYSIS_RATE), null);
    assert.equal(SC.findHum(new Float32Array(SC.ANALYSIS_RATE * 6), SC.ANALYSIS_RATE), null);
    const near120 = [47, 46, 47, 46, 47, 47, 46, 47, 46, 47, 46, 47];
    const r = await notesOf(V.sing(V.melody(near120), { vib: 0.03, jitter: 0.001, lead: 0.5, tail: 0.5 }));
    assert.equal(r.hum, 0); assert.equal(names(r.midis), names(near120));
  });
  await check('The hum filter keeps a note 3 Hz away and removes the hum from the very first tenth of a second', async () => {
    const sr = SC.ANALYSIS_RATE, n = sr * 4, x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = 0.1 * Math.sin((2 * Math.PI * 147 * i) / sr) + 0.05 * Math.sin((2 * Math.PI * 150 * i) / sr + 1);
    SC.removeHum(x, sr, [150]);
    const amp = (f, a, b) => { let c = 0, s = 0; for (let i = a; i < b; i++) { c += x[i] * Math.cos((2 * Math.PI * f * i) / sr); s += x[i] * Math.sin((2 * Math.PI * f * i) / sr); } return (2 * Math.hypot(c, s)) / (b - a); };
    // a 3 Hz wide notch leaves a tone 3 Hz away at 3 / sqrt(3^2 + 1.5^2) = 89% of its strength
    assert.ok(amp(147, sr, 3 * sr) > 0.085, 'the 147 Hz note keeps nearly all its strength: ' + amp(147, sr, 3 * sr).toFixed(3));
    assert.ok(amp(150, sr, 3 * sr) < 0.002, 'the 150 Hz hum is gone: ' + amp(150, sr, 3 * sr).toFixed(4));
    const h = new Float32Array(n); // hum alone, from the first sample
    for (let i = 0; i < n; i++) h[i] = 0.05 * Math.sin((2 * Math.PI * 150 * i) / sr + 1);
    SC.removeHum(h, sr, [150]);
    let first = 0; for (let i = 0; i < sr * 0.1; i++) first = Math.max(first, Math.abs(h[i]));
    assert.ok(first < 0.005, 'under a tenth of the hum is left in the first 0.1 s: ' + first.toFixed(4));
  });

  // 5. The fingering itself, and the guidance when a note really cannot be placed.
  await check('Every note from E2 to G5 has a fingering; notes outside have none', () => {
    for (let m = 40; m <= 79; m++) assert.ok(SC.fingerTab([m])[0], SC.midiName(m) + ' should be playable');
    for (const m of [39, 80]) assert.equal(SC.fingerTab([m])[0], null);
  });
  await check('Fingerings stay close together: no move over 4 frets in Mary Had a Little Lamb (as sung by a baritone)', () => {
    const f = SC.fingerTab(BARITONE);
    for (let i = 1; i < f.length; i++) if (f[i].f && f[i - 1].f) assert.ok(Math.abs(f[i].f - f[i - 1].f) <= 4, `move ${i}: ${f[i - 1].f} -> ${f[i].f}`);
  });
  await check('A chirp far above the melody is named as possibly not sung, with the octave suggestion kept', async () => {
    const x = V.sing(V.melody(BARITONE), { tail: 0.6 });
    V.tone(x, 12.1, 0.3, 2400, 0.15); // a phone chirp after the last note
    const r = await SC.analyze(x, SR, {}), midis = r.notes.map((n) => n.midi), t = tab(midis);
    assert.equal(t.unplayable, 1, 'the chirp is the only ? mark: ' + names(midis));
    const tr = SC.tabRange(midis, t.k);
    assert.deepEqual(tr.stray, tr.out, 'the out-of-range note is reported as far from the melody');
    assert.ok(midis[tr.stray[0]] > 90);
  });
  await check('Whistling then singing in one take: every ? explained by the octave setting, none called a stray sound', async () => {
    const midis = WHISTLE.slice(0, 13).concat(BASS.slice(13)), t = tab(midis), tr = SC.tabRange(midis, t.k);
    assert.ok(t.unplayable > 0);
    assert.deepEqual(tr.stray, [], 'half the melody is not a stray sound');
  });
  await check('A sung falsetto top note out of reach is reported, with the setting that places it', () => {
    const midis = [36, 38, 40, 43, 48, 52, 55, 60, 64, 67, 72, 67, 64, 60, 55, 48, 43, 40, 38, 36];
    const t = tab(midis), tr = SC.tabRange(midis, t.k);
    assert.equal(t.k, 1); assert.deepEqual(tr.out.map((i) => midis[i]), [72]);
    assert.ok(tr.others.includes(0), 'as sung, C5 fits');
  });
  await check('Text tab explains ? only when there is one', () => {
    const notes = [{ midi: 52 }, { midi: 100 }], frets = SC.fingerTab([52, 100]);
    assert.match(SC.textTab(notes, frets, 0), /\? = a note this octave setting cannot reach/);
    assert.doesNotMatch(SC.textTab([{ midi: 52 }], SC.fingerTab([52]), 0), /\? =/);
  });

  console.log(`\n${count} tab and hum checks passed` + (fails ? `, ${fails} FAILED` : ': ALL PASSED'));
  process.exit(fails ? 1 : 0);
})();
