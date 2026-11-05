// Melody detection and guitar placement, using controlled synthetic singing (no personal files).
const assert = require('assert');
const SC = require('../song-catcher/detect.js');
const { SR, sing, melody, BDAY, VOICES } = require('./synth-voice.js');
let count = 0;
const check = (name, fn) => { fn(); count++; console.log('PASS  ' + name); };
const asyncCheck = async (name, fn) => { await fn(); count++; console.log('PASS  ' + name); };

(async () => {
  // ---- guitar placement
  check('positions: open low E is string 0 fret 0; G5 needs the 15th fret of the high E', () => {
    assert.deepEqual(SC.positions(40, SC.STANDARD_TUNING, 15), [{ s: 0, f: 0 }]);
    assert.deepEqual(SC.positions(79, SC.STANDARD_TUNING, 15), [{ s: 5, f: 15 }]);
    assert.deepEqual(SC.positions(80, SC.STANDARD_TUNING, 15), []);
    assert.deepEqual(SC.positions(39, SC.STANDARD_TUNING, 15), []);
  });
  check('tabRange names the notes out of reach and the settings that would reach them', () => {
    const tr = SC.tabRange([60, 84, 62], 0);
    assert.deepEqual(tr.out, [1]);
    assert.equal(SC.midiName(tr.low), 'E2');
    assert.equal(SC.midiName(tr.high), 'G5');
    assert.ok(tr.others.includes(-1));
    assert.deepEqual(SC.tabRange([30, 100], 0).others, [], 'a span wider than the guitar cannot be placed by any one setting');
  });
  check('chooseOctaveShift places whistled melodies two octaves down and bass melodies as sung or up', () => {
    assert.equal(SC.chooseOctaveShift([84, 86, 88, 91, 96]) < 0, true);
    assert.equal(SC.chooseOctaveShift([45, 47, 50]), 0);
    assert.equal(SC.chooseOctaveShift([36, 38, 40, 43]), 1);
  });
  check('fingerTab marks only genuinely unplaceable notes as missing', () => {
    const frets = SC.fingerTab([60, 100, 64]);
    assert.ok(frets[0] && frets[2]);
    assert.equal(frets[1], null);
    const t = SC.textTab([{ midi: 60 }, { midi: 100 }], SC.fingerTab([60, 100]), 0);
    assert.match(t, /\?/);
  });

  // ---- octave check unit
  check('octaveCheck keeps a clean fundamental and moves off a harmonic dip', () => {
    const d = new Float64Array(400).fill(1);
    d[100] = 0.01; d[200] = 0.005;
    assert.equal(SC.octaveCheck(d, 100, 399), 100, 'near-perfect first dip is kept');
    const e = new Float64Array(400).fill(1);
    e[100] = 0.12; e[200] = 0.02;
    assert.equal(SC.octaveCheck(e, 100, 399), 200, 'harmonic dip moves to the deeper dip at twice the period');
    const f = new Float64Array(400).fill(1);
    f[90] = 0.1; f[270] = 0.02;
    assert.equal(SC.octaveCheck(f, 90, 399), 270, 'third harmonic');
    const g = new Float64Array(400).fill(1);
    g[100] = 0.1; g[200] = 0.08;
    assert.equal(SC.octaveCheck(g, 100, 399), 100, 'a slightly deeper dip is not enough to halve the pitch');
  });

  // ---- regression: the reported '?' symptom and its cause
  await asyncCheck('detection reads every synthetic voice at the sung octave (was 121 of 881 notes wrong)', async () => {
    let total = 0, octave = 0, q = 0;
    for (const [name, v] of Object.entries(VOICES)) {
      for (let base = v.range[0]; base <= v.range[1]; base += 3) {
        const truth = BDAY.map((s) => base + s);
        const r = await SC.analyze(sing(melody(base, BDAY), v), SR, { sensitivity: 0.5 });
        const got = r.notes.map((n) => n.midi);
        for (let i = 0; i < Math.min(got.length, truth.length); i++) {
          total++;
          const dd = got[i] - truth[i];
          if (dd !== 0 && (dd % 12 === 0 || Math.abs(dd) === 19)) octave++;
        }
        const k = SC.chooseOctaveShift(got);
        q += SC.fingerTab(got.map((m) => m + 12 * k)).filter((p) => !p).length;
        void name;
      }
    }
    assert.ok(total > 850, `notes ${total}`);
    assert.equal(octave, 0, `octave/harmonic errors: ${octave}`);
    assert.equal(q, 0, 'no ? in the tab');
  });
  await asyncCheck('vibrato and scooped onsets no longer produce ? in the tab (reproduced before the fix)', async () => {
    let q = 0;
    for (const extra of [{ vibrato: 0.7 }, { tilt: 0.6 }, { noise: 0.03, vibrato: 0.5, glide: 2 }]) {
      for (const v of Object.values(VOICES)) {
        for (let base = v.range[0]; base <= v.range[1]; base += 3) {
          const r = await SC.analyze(sing(melody(base, BDAY), { ...v, ...extra }), SR, { sensitivity: 0.5 });
          const got = r.notes.map((n) => n.midi);
          const k = SC.chooseOctaveShift(got);
          q += SC.fingerTab(got.map((m) => m + 12 * k)).filter((p) => !p).length;
        }
      }
    }
    assert.equal(q, 0, `? count ${q}`);
  });
  await asyncCheck('a melody with a real octave leap keeps the leap', async () => {
    const steps = [0, 4, 7, 12, 7, 4, 0, 12, 0];
    const r = await SC.analyze(sing(melody(55, steps), VOICES.tenor), SR, { sensitivity: 0.5 });
    assert.deepEqual(r.notes.map((n) => n.midi), steps.map((s) => 55 + s));
  });
  console.log(`test-detect: ${count} checks passed`);
})().catch((e) => { console.error('FAIL ', e.message); process.exit(1); });
