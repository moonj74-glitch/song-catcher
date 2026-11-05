// Guitar tab logic: ranges, octave choice, fingering, and how out-of-range notes are shown.
// Pure Node checks; no browser.
const assert = require('assert');
const SC = require('../song-catcher/detect.js');
let count = 0;
function check(name, fn) { fn(); count++; console.log('PASS  ' + name); }
const names = (ms) => ms.map(SC.midiName).join(' ');

check('Every note of standard tuning within 15 frets has a position, and nothing outside does', () => {
  for (let m = 30; m <= 90; m++) {
    const ps = SC.positions(m, SC.STANDARD_TUNING, SC.MAX_FRET);
    assert.equal(ps.length > 0, m >= 40 && m <= 79, SC.midiName(m));
    ps.forEach((p) => assert.equal(SC.STANDARD_TUNING[p.s] + p.f, m));
  }
});

check('Automatic octave places typical sung ranges completely (bass to whistle)', () => {
  const tune = [0, 2, 4, 5, 7, 9, 11, 12, 7, 4, 0];
  for (const base of [36, 43, 48, 55, 60, 67, 72, 84, 91]) {
    const ms = tune.map((d) => base + d), k = SC.chooseOctaveShift(ms);
    const plan = SC.tabPlan(ms, k);
    assert.ok(plan.frets.every(Boolean), 'all placed for ' + SC.midiName(base));
    assert.ok(plan.moved.every((d) => d === 0), 'nothing moved for ' + SC.midiName(base));
  }
});

check('A stray low note is shown an octave or two away instead of "?", next to its neighbours', () => {
  const ms = [35, 62, 64, 66, 67, 69, 71, 72, 74]; // B1 hum, then a D major tune
  const k = SC.chooseOctaveShift(ms);
  assert.ok(SC.fingerTab(ms.map((m) => m + 12 * k)).some((p) => !p), 'the old tab had a ?');
  const plan = SC.tabPlan(ms, k);
  assert.ok(plan.frets.every(Boolean), 'every note now has a position');
  assert.equal(plan.moved[0] % 12, 0);
  assert.notEqual(plan.moved[0], 0);
  const sounding = 35 + 12 * k + plan.moved[0];
  assert.ok(Math.abs(sounding - (62 + 12 * k)) <= 12, 'moved near its neighbour, not to an extreme: ' + SC.midiName(sounding));
  assert.ok(plan.moved.slice(1).every((d) => d === 0), 'the rest of the melody is untouched');
});

check('Only settings that place EVERY note are suggested', () => {
  const ms = [35, 62, 64, 66, 67, 69, 71, 72, 74];
  const k = SC.chooseOctaveShift(ms);
  const tr = SC.tabRange(ms, k);
  assert.deepEqual(tr.out, [0]);
  assert.deepEqual(tr.others, [], 'no single setting places the hum and the tune together');
  const high = [62, 64, 66, 81, 83]; // a tune that fits "1 octave lower" completely
  assert.ok(SC.tabRange(high, 0).others.includes(-1));
});

check('A note no octave move can reach still shows "?" honestly', () => {
  const plan = SC.tabPlan([12, 60, 62], 0); // C0 is three octaves below the guitar
  assert.equal(plan.frets[0], null);
  assert.ok(plan.frets[1] && plan.frets[2]);
});

check('Stray-note hints: far from the tune and short, at an edge or unsure; never corrected notes', () => {
  const note = (midi, i, len, extra) => Object.assign({ midi, start: i, end: i + (len || 0.5), conf: 0.9 }, extra || {});
  const tune = [62, 64, 66, 67, 69, 71].map((m, i) => note(m, i + 1));
  assert.deepEqual(SC.strayNotes([note(35, 0)].concat(tune)), [0], 'at the start');
  assert.deepEqual(SC.strayNotes(tune.slice(0, 3).concat([note(90, 4, 0.1)], tune.slice(3))), [3], 'short and far');
  assert.deepEqual(SC.strayNotes(tune.slice(0, 3).concat([note(90, 4, 1.2)], tune.slice(3))), [], 'long, confident and in the middle: maybe on purpose');
  assert.deepEqual(SC.strayNotes([note(35, 0, 0.5, { edited: true })].concat(tune)), [], 'corrected by the person');
  assert.deepEqual(SC.strayNotes(tune.map((n) => Object.assign({}, n, { midi: n.midi + 7 }))), [], 'a normal tune has none');
});

check('Text tab marks moved notes with (n), explains them, and keeps columns aligned', () => {
  const ms = [35, 62, 64, 66, 67, 69, 71, 72, 74];
  const k = SC.chooseOctaveShift(ms), plan = SC.tabPlan(ms, k);
  const txt = SC.textTab(ms.map((midi) => ({ midi })), plan.frets, k, plan.moved);
  assert.match(txt, /\(\d+\)/);
  assert.match(txt, /\(n\) = a note out of the guitar's range at this setting/);
  assert.doesNotMatch(txt, /\?/);
  const rows = txt.split('\n').filter((l) => /^[eBGDAE]\|/.test(l));
  assert.equal(rows.length, 6);
  assert.equal(new Set(rows.map((r) => r.length)).size, 1, 'all six strings the same length');
  const plain = SC.textTab([{ midi: 60 }, { midi: 62 }], SC.fingerTab([60, 62]), 0);
  assert.doesNotMatch(plain, /\(n\)/, 'no legend when nothing moved');
});

check('Fingering never jumps more than four frets between neighbouring notes of a stepwise line', () => {
  const frets = SC.fingerTab([60, 62, 64, 65, 67, 69, 71, 72]);
  assert.ok(frets.every(Boolean));
  for (let i = 1; i < frets.length; i++) {
    if (frets[i].f === 0 || frets[i - 1].f === 0) continue; // open strings need no hand movement
    assert.ok(Math.abs(frets[i].f - frets[i - 1].f) <= 4, 'jump at note ' + i);
  }
});

console.log(count + ' guitar checks: ALL PASSED');
