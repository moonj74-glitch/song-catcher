// Guitar tab checks (Node): octave choice, fingering, out-of-range notes and the text tab.
'use strict';
const assert = require('assert');
const SC = require('../song-catcher/detect.js');
let count = 0;
function check(name, fn) { fn(); count++; console.log('PASS  ' + name); }

check('Range of the tab is E2 to G5 (open low E to the 15th fret of high E)', () => {
  assert.deepStrictEqual(SC.positions(40, SC.STANDARD_TUNING, 15), [{ s: 0, f: 0 }]);
  assert.deepStrictEqual(SC.positions(39, SC.STANDARD_TUNING, 15), []);
  assert.ok(SC.positions(79, SC.STANDARD_TUNING, 15).some((p) => p.s === 5 && p.f === 15));
  assert.deepStrictEqual(SC.positions(80, SC.STANDARD_TUNING, 15), []);
});
check('A melody inside the range plays as sung, with no moved notes', () => {
  const ms = [60, 62, 64, 65, 67, 65, 64, 62];
  assert.strictEqual(SC.chooseOctaveShift(ms), 0);
  const fr = SC.fingerTabFolded(ms);
  assert.ok(fr.every((p) => p && !p.fold));
  assert.deepStrictEqual(fr, SC.fingerTab(ms));
});
check('Out-of-range notes are moved by whole octaves into range, never left blank', () => {
  const r = SC.foldIntoRange([36, 50, 79, 80, 100, 30, 104]);
  assert.deepStrictEqual(r.folds, [12, 0, 0, -12, -24, 12, -36]);
  r.midis.forEach((m) => assert.ok(m >= 40 && m <= 79, 'in range: ' + m));
  r.midis.forEach((m, i) => assert.strictEqual(Math.abs(m - [36, 50, 79, 80, 100, 30, 104][i]) % 12, 0));
});
check('Folded fingerings carry how far each note was moved; in-range notes carry nothing', () => {
  const fr = SC.fingerTabFolded([36, 69, 71, 73]);
  assert.ok(fr.every(Boolean));
  assert.strictEqual(fr[0].fold, 12);
  assert.ok(fr.slice(1).every((p) => !('fold' in p)));
  assert.strictEqual(SC.tabRange([36, 69, 71, 73], 0).out.length, 1); // still reported as out of range
});
check('Every pitch detection can report (60 Hz to G#7) gets a fingering at every octave setting', () => {
  for (const k of [0, 1, -1, 2, -2]) for (let m = 34; m <= 104; m++) assert.ok(SC.fingerTabFolded([m + 12 * k])[0], m + ' at ' + k);
});
check('Plain fingerTab is unchanged: it still returns no position out of range', () => {
  assert.deepStrictEqual(SC.fingerTab([36, 60]).map((p) => p && p.f), [null, SC.fingerTab([60])[0].f]);
});
check('Text tab marks moved notes (^ up, v down) and explains the marks', () => {
  const notes = [36, 69, 71, 100].map((midi) => ({ midi }));
  const txt = SC.textTab(notes, SC.fingerTabFolded(notes.map((n) => n.midi)), 0);
  assert.ok(!/\?/.test(txt), txt);
  assert.ok(/\d\^/.test(txt) && /\dvv/.test(txt), txt);
  assert.ok(/\^ after a fret/.test(txt));
  const plain = SC.textTab([60, 62].map((midi) => ({ midi })), SC.fingerTabFolded([60, 62]), 0);
  assert.ok(!/\^ after a fret/.test(plain));
  const lines = txt.trim().split('\n').slice(-6);
  assert.ok(lines.every((l) => l.length === lines[0].length), 'tab rows line up');
});
check('Automatic octave still prefers placing every note when one setting can', () => {
  for (const ms of [[84, 86, 88, 89, 91], [96, 98, 100], [33, 36, 38], [45, 52, 57, 64, 69, 76]]) {
    const k = SC.chooseOctaveShift(ms);
    assert.ok(SC.fingerTab(ms.map((m) => m + 12 * k)).every(Boolean), ms + ' at ' + k);
  }
});
console.log(count + ' tab checks: ALL PASSED');
