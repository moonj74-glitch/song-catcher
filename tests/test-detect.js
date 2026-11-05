// Detection checks with controlled synthetic recordings (Node, no browser).
// Covers the "?" in the guitar tab: octave misreads, and noises read as very low notes.
'use strict';
const assert = require('assert');
const SC = require('../song-catcher/detect.js');
const T = require('./synth.js');
let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }

// Detected note that best covers [t0, t0 + 0.45].
const noteAt = (notes, t0) => notes.filter((n) => n.end > t0 + 0.05 && n.start < t0 + 0.4).sort((a, b) => (b.end - b.start) - (a.end - a.start))[0];
const names = (ms) => ms.map(SC.midiName).join(' ');

async function sequence(list, opts) {
  const o = Object.assign({ gap: 0.7, dur: 0.55 }, opts || {});
  const out = T.buffer(list.length * o.gap + 1);
  list.forEach(([m, v], i) => (v === 'whistle' ? T.whistle(out, 0.3 + i * o.gap, o.dur, m) : T.voice(out, 0.3 + i * o.gap, o.dur, m, { v, vib: o.vib == null ? 0.3 : o.vib, hp: o.hp })));
  if (o.noise) T.noise(out, o.noise);
  const r = await SC.analyze(out, T.SR, {});
  return list.map(([m], i) => { const n = noteAt(r.notes, 0.3 + i * o.gap); return n ? n.midi : null; });
}

(async () => {
  // Each of these was read an octave too high before 0.6.6: the 2nd harmonic sits on the vowel's
  // first resonance, and YIN took a shallow half-period dip. (A4 "ah" was read as A5, and so on.)
  const misread = [[69, 'a'], [57, 'e'], [56, 'e'], [58, 'o'], [52, 'u'], [51, 'u'], [53, 'u'], [50, 'i']];
  for (const vib of [0, 0.3, 0.7]) {
    await check(`Sung notes once read an octave high are read correctly (vibrato ${vib})`, async () => {
      const got = await sequence(misread, { vib });
      assert.deepStrictEqual(got, misread.map(([m]) => m), 'got ' + names(got.map((x) => x || 0)));
    });
  }
  await check('No note from G2 to C6, in any vowel, is read at the wrong octave (105 notes)', async () => {
    const list = [];
    for (const v of Object.keys(T.VOWELS)) for (let m = 43; m <= 84; m += 2) list.push([m, v]);
    const wrong = []; let octave = 0;
    for (let c = 0; c < list.length; c += 12) {
      const part = list.slice(c, c + 12), got = await sequence(part);
      part.forEach(([m, v], i) => {
        if (got[i] === m) return;
        if (got[i] && (got[i] - m) % 12 === 0) octave++;
        wrong.push(v + ':' + SC.midiName(m) + '->' + (got[i] ? SC.midiName(got[i]) : 'none'));
      });
    }
    assert.strictEqual(octave, 0, wrong.join(' '));
    // Known limitation, unchanged from 0.6.5: quiet, very high "ee"/"oo" notes (A5-B5) can be missed
    // or read off. 0.6.5 got 98 of these 105 right with 4 octave errors; 0.6.6 gets 102 with none.
    assert.ok(list.length - wrong.length >= 102, wrong.join(' '));
  });
  await check('High notes, whistles and pure tones are not pulled an octave down', async () => {
    const hi = [[74, 'i'], [77, 'i'], [80, 'i'], [76, 'e'], [77, 'a'], [81, 'a'], [79, 'o']];
    for (const vib of [0, 0.3, 0.7]) assert.deepStrictEqual(await sequence(hi, { vib }), hi.map(([m]) => m));
    const wh = [84, 86, 88, 91, 93, 96, 98, 100].map((m) => [m, 'whistle']);
    assert.deepStrictEqual(await sequence(wh), wh.map(([m]) => m));
  });
  await check('Real octave leaps in a melody are kept', async () => {
    const leaps = [[60, 'a'], [72, 'a'], [71, 'o'], [67, 'e'], [69, 'a'], [48, 'o'], [60, 'a'], [43, 'o'], [55, 'a'], [69, 'i'], [57, 'i'], [69, 'e']];
    assert.deepStrictEqual(await sequence(leaps), leaps.map(([m]) => m));
  });
  await check('Room noise and a phone microphone\'s high-pass do not change the notes', async () => {
    const list = [[45, 'a'], [48, 'o'], [52, 'e'], [55, 'u'], [57, 'a'], [60, 'o'], [64, 'e'], [67, 'a'], [72, 'o'], [76, 'a']];
    assert.deepStrictEqual(await sequence(list, { noise: 0.016 }), list.map(([m]) => m));
    const low = [[48, 'a'], [50, 'o'], [52, 'e'], [53, 'u'], [55, 'a']];
    assert.deepStrictEqual(await sequence(low, { hp: 160 }), low.map(([m]) => m));
  });

  // The reported "?": noises read as very low notes, two octaves or more below the singer.
  const tabUnplaced = (ms) => { const k = SC.chooseOctaveShift(ms); return SC.fingerTab(ms.map((m) => m + 12 * k)).filter((p) => !p).length; };
  await check('Reproduction: creak and a mic bump no longer become low notes; the melody is exact', async () => {
    const r = await SC.analyze(T.sopranoWithNoises(), T.SR, {});
    assert.deepStrictEqual(r.notes.map((n) => n.midi), T.SOPRANO, 'got ' + names(r.notes.map((n) => n.midi)));
    assert.strictEqual(tabUnplaced(r.notes.map((n) => n.midi)), 0);
  });
  await check('Each noise on its own is left out (creak; bump; both with room noise)', async () => {
    for (const o of [{ bump: false, noise: 0 }, { creak: false, noise: 0 }, {}]) {
      const r = await SC.analyze(T.sopranoWithNoises(o), T.SR, {});
      assert.deepStrictEqual(r.notes.map((n) => n.midi), T.SOPRANO, JSON.stringify(o) + ' got ' + names(r.notes.map((n) => n.midi)));
    }
  });
  await check('A long low note is still kept: only short pieces two octaves under the melody are left out', async () => {
    const out = T.buffer(6);
    T.SOPRANO.slice(0, 5).forEach((m, i) => T.voice(out, 0.3 + i * 0.6, 0.5, m));
    T.voice(out, 3.4, 1.0, 45, { v: 'o' }); // A2 held a full second
    const r = await SC.analyze(out, T.SR, {});
    assert.ok(r.notes.some((n) => n.midi === 45), 'got ' + names(r.notes.map((n) => n.midi)));
  });
  await check('Low voices keep their low notes (a bass singing E2 to E3)', async () => {
    const list = [[40, 'o'], [43, 'a'], [45, 'o'], [47, 'a'], [52, 'o'], [45, 'a']];
    assert.deepStrictEqual(await sequence(list), list.map(([m]) => m));
  });
  console.log(count + ' detection checks: ALL PASSED');
})().catch((e) => { console.error(e.stack || e); process.exitCode = 1; });
