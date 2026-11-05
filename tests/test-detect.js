// Pure Node checks of melody detection and guitar fingering, on synthetic recordings (tests/synth.js).
// Why the tab showed ? for real recordings: a steady background hum (mains 60 Hz, or 50 Hz with its
// 100 Hz harmonic) was read as notes in the quiet moments. For a high voice those notes cannot be
// placed in the same octave setting as the melody (shown as ?); for a low voice the whole tab was
// moved up an octave to fit them; and the 100 Hz harmonic added wrong notes inside the melody's range.
const assert = require('assert');
const SC = require('../song-catcher/detect.js');
const { SR, make, tune, MELODIES } = require('./synth.js');
let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }
const names = (r) => r.notes.map((n) => SC.midiName(n.midi)).join(' ');
const tab = (r) => { const ms = r.notes.map((n) => n.midi), k = SC.chooseOctaveShift(ms); return { k, frets: SC.fingerTab(ms.map((m) => m + 12 * k)) }; };
const expect = { low: 'A2 A2 E3 E3 F#3 F#3 E3 D3 D3 C#3 C#3 B2 B2 A2', high: 'G4 G4 D5 D5 E5 E5 D5 C5 C5 B4 B4 A4 A4 G4' };
(async () => {
  // ---- the guitar range itself (standard tuning, 15 frets): E2 to G5
  await check('E2 is the open low string; G5 is the 15th fret of the high string; G#5 and D#2 cannot be placed', () => {
    assert.deepEqual(SC.positions(40, SC.STANDARD_TUNING, 15), [{ s: 0, f: 0 }]);
    assert.ok(SC.positions(79, SC.STANDARD_TUNING, 15).some((p) => p.s === 5 && p.f === 15));
    assert.equal(SC.positions(80, SC.STANDARD_TUNING, 15).length, 0); assert.equal(SC.positions(39, SC.STANDARD_TUNING, 15).length, 0);
  });
  await check('the automatic octave places a high voice an octave lower and a low voice as sung', () => {
    assert.equal(SC.chooseOctaveShift(MELODIES.high.filter(([m]) => m != null).map(([m]) => m)), -1);
    assert.equal(SC.chooseOctaveShift(MELODIES.low.filter(([m]) => m != null).map(([m]) => m)), 0);
  });
  await check('fingering keeps the hand still: a repeated note stays on one string and fret', () => {
    const f = SC.fingerTab([57, 57, 57, 59, 57]); assert.ok(f.every(Boolean)); assert.deepEqual(f[0], f[1]); assert.deepEqual(f[1], f[2]);
  });
  await check('a note the tab cannot place is shown as ? in the text tab, and only that note', () => {
    const notes = [64, 90, 67].map((midi) => ({ midi })), frets = SC.fingerTab(notes.map((n) => n.midi)), t = SC.textTab(notes, frets, 0);
    assert.equal(frets[1], null); assert.ok(frets[0] && frets[2]); assert.equal((t.match(/\?/g) || []).length, 1);
    const r = SC.tabRange([64, 90, 67], 0); assert.deepEqual(r.out, [1]); assert.deepEqual(r.others, [-1, -2]);
  });
  // ---- detection
  for (const [v, o, label] of [['low', {}, 'a low voice'], ['high', { vibrato: true }, 'a high voice with vibrato'], ['low', { vibrato: true, breath: 0.01 }, 'a low voice with vibrato and breath noise'], ['high', { ess: 0.25 }, 'a high voice with "s" sounds']]) {
    await check(`${label}: the right notes, nothing left out, every note on the tab`, async () => {
      const r = await SC.analyze(make(MELODIES[v], o), SR, { sensitivity: 0.5 });
      assert.equal(names(r), expect[v]); assert.equal(r.leftOut, 0); assert.ok(tab(r).frets.every(Boolean));
    });
  }
  await check('a two-octave tune (G3 to G5) is placed as sung, every note on the tab', async () => {
    const r = await SC.analyze(make(MELODIES.wide, { vibrato: true }), SR, {});
    assert.equal(names(r), 'G3 B3 D4 G4 B4 D5 G5 D5 B4 G4 D4 B3 G3'); const t = tab(r); assert.equal(t.k, 0); assert.ok(t.frets.every(Boolean));
  });
  for (const sens of [0.5, 1]) {
    await check(`(the reported ?) a high voice with 60 Hz hum, sensitivity ${sens}: no hum notes, no ?, the melody an octave lower as usual`, async () => {
      const r = await SC.analyze(make(MELODIES.high, { vibrato: true, hum: 0.03, ess: 0.25 }), SR, { sensitivity: sens });
      assert.equal(names(r), expect.high); const t = tab(r); assert.equal(t.k, -1); assert.ok(t.frets.every(Boolean)); assert.ok(r.leftOut >= 1);
    });
    await check(`a low voice with 60 Hz hum, sensitivity ${sens}: the tab is not pushed up an octave to fit the hum`, async () => {
      const r = await SC.analyze(make(MELODIES.low, { hum: 0.03 }), SR, { sensitivity: sens });
      assert.equal(names(r), expect.low); assert.equal(tab(r).k, 0);
    });
    await check(`50 Hz hum with its 100 Hz harmonic, sensitivity ${sens}: no wrong G2 notes inside a low melody, none on a high one`, async () => {
      const lo = await SC.analyze(make(MELODIES.low, { hum: 0.01, humHz: 50, humHarmonic: 0.03 }), SR, { sensitivity: sens });
      const hi = await SC.analyze(make(MELODIES.high, { vibrato: true, hum: 0.01, humHz: 50, humHarmonic: 0.03 }), SR, { sensitivity: sens });
      assert.equal(names(lo), expect.low); assert.equal(names(hi), expect.high); assert.equal(tab(hi).k, -1);
    });
    await check(`a melody sung on the hum's own pitch (B2 over 60 Hz hum), sensitivity ${sens}: the sung notes stay`, async () => {
      const r = await SC.analyze(make(tune([47, 50, 52, 47, 50, 47], 0.5), { hum: 0.02 }), SR, { sensitivity: sens });
      assert.equal(names(r), 'B2 D3 E3 B2 D3 B2');
    });
  }
  await check('a loud D2 far below a high melody is a real note: kept, and the only note the tab cannot place', async () => {
    const mel = MELODIES.high.slice(0, 7).concat([[38, 0.6]], MELODIES.high.slice(8));
    const r = await SC.analyze(make(mel, { vibrato: true }), SR, {});
    assert.ok(r.notes.some((n) => n.midi === 38)); assert.equal(r.leftOut, 0);
    const ms = r.notes.map((n) => n.midi), tr = SC.tabRange(ms, SC.chooseOctaveShift(ms)); assert.equal(tr.out.length, 1); assert.equal(ms[tr.out[0]], 38);
  });
  await check('no hum, no drone: a clean recording has none, and a soft first or last note is not mistaken for one', async () => {
    const meas = async (x) => SC.measure(SC.resample(x, SR, SC.ANALYSIS_RATE), SC.ANALYSIS_RATE, { voicing: 0.3, gate: 0.07 });
    assert.equal(SC.findDrone(await meas(make(MELODIES.low))), null);
    assert.equal(SC.findDrone(await meas(make(MELODIES.low, { gain: (m, t0) => (t0 < 0.5 || t0 > 5.5 ? 0.12 : 1) }))), null);
    const d = SC.findDrone(await meas(make(MELODIES.high, { hum: 0.03 }))); assert.ok(d && Math.abs(d.midi - (69 + 12 * Math.log2(60 / 440))) < 0.2);
  });
  console.log(`${count} detection and fingering checks: ALL PASSED`);
})().catch((e) => { console.error('FAIL ', e && e.stack || e); process.exit(1); });
