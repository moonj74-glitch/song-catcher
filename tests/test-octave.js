// Melody detection and guitar fingering checks. Pure Node, synthetic sound only.
'use strict';
const assert = require('assert');
const SC = require('../song-catcher/detect.js');
const { SR, sing } = require('./synth.js');

let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }

const detect = async (x, sens) => (await SC.analyze(x, SR, { sensitivity: sens == null ? 0.5 : sens })).notes.map((n) => n.midi);
// What the app's tab shows in automatic mode: how many notes would be ?
const autoTab = (midis) => {
  const k = SC.chooseOctaveShift(midis);
  const frets = SC.fingerTab(midis.map((m) => m + 12 * k));
  return { k, frets, unplaced: frets.filter((p) => !p).length };
};
const name = (ms) => ms.map(SC.midiName).join(' ');

const MELODIES = {
  'low voice (A2 to A3)': [45, 48, 52, 55, 57, 55, 52, 48],
  'middle voice (C4 to C5)': [60, 62, 64, 65, 67, 69, 71, 72],
  'high voice (C5 to C6)': [72, 76, 79, 84, 81, 79, 76, 72],
  'bass voice (D2 to A2)': [38, 40, 43, 45, 43, 40],
  'soprano (C6 to C7)': [84, 86, 88, 91, 93, 96],
};

(async () => {
  /* ---- fingering contracts ---- */
  await check('Every note in standard tuning range gets a string and fret, none past the 15th', async () => {
    for (let m = 40; m <= 79; m++) {
      const ps = SC.positions(m, SC.STANDARD_TUNING, SC.MAX_FRET);
      assert(ps.length > 0, SC.midiName(m) + ' has no position');
      for (const p of ps) { assert(p.f >= 0 && p.f <= 15); assert.equal(SC.STANDARD_TUNING[p.s] + p.f, m); }
    }
    assert.equal(SC.positions(39, SC.STANDARD_TUNING, SC.MAX_FRET).length, 0);
    assert.equal(SC.positions(80, SC.STANDARD_TUNING, SC.MAX_FRET).length, 0);
  });
  await check('Fingering keeps the hand near one place for a simple scale', async () => {
    const frets = SC.fingerTab([60, 62, 64, 65, 67]);
    assert(frets.every(Boolean));
    const fs = frets.map((p) => p.f);
    assert(Math.max(...fs) - Math.min(...fs) <= 4, 'frets ' + fs.join(','));
  });
  await check('Automatic octave moves high and low melodies into the guitar range', async () => {
    assert.equal(autoTab([72, 76, 79, 84]).unplaced, 0);
    assert.equal(autoTab([72, 76, 79, 84]).k, -1);
    assert.equal(autoTab([84, 88, 91, 96, 100]).k, -2);
    assert.equal(autoTab([33, 36, 38]).k, 1);
    assert.equal(autoTab([45, 48, 52]).k, 0);
  });
  await check('A note the chosen octave cannot reach stays in place, shows as ?, and another setting is named', async () => {
    const ms = [43, 55, 67, 79, 86]; // G2 to D6: more than three octaves
    const t = autoTab(ms);
    assert.equal(t.unplaced, 1);
    const tr = SC.tabRange(ms, t.k);
    assert.deepEqual(tr.out, [4]);
    // Another setting places D6, but then G2 falls out: the guidance says other notes may do so.
    assert(tr.others.includes(-1));
    assert.deepEqual(SC.tabRange(ms, -1).out, [0]);
    assert.equal(SC.midiName(tr.low), 'E2'); assert.equal(SC.midiName(tr.high), 'G5');
    const txt = SC.textTab(ms.map((m) => ({ midi: m })), t.frets, t.k);
    assert(/\?/.test(txt.split('\n').find((l) => l.startsWith('e|'))), 'text tab marks it with ?');
  });
  await check('Manual octave setting reports which other setting would place the ? notes', async () => {
    const ms = [72, 76, 79, 84];
    const tr = SC.tabRange(ms, 0); // "As sung": C6 is above the 15th fret of the high E string
    assert.deepEqual(tr.out, [3]);
    assert(tr.others.includes(-1));
  });

  /* ---- detection: clean singing ---- */
  for (const [label, mel] of Object.entries(MELODIES)) {
    await check('Clean singing, ' + label + ': every note found at the right pitch, nothing shown as ?', async () => {
      const got = await detect(sing(mel));
      assert.equal(name(got), name(mel));
      assert.equal(autoTab(got).unplaced, 0);
    });
  }
  await check('Whistled melody (pure tone, C6 to C7) is found at the right pitch', async () => {
    const mel = [84, 88, 91, 96, 93, 91];
    assert.equal(name(await detect(sing(mel, { harm: [1] }))), name(mel));
  });

  /* ---- detection: breathy, noisy singing (the reported ? problem) ----
     Version 0.6.5 read many of these notes one or more octaves too low (C5 as F3, E5 as E3...),
     because when noise made no dip clearly deepest it took whichever was deepest by chance.
     The melody then spread over more than three octaves and the tab showed ? for C6. */
  await check('Breathy high voice: no note read an octave or more too low, nothing shown as ?', async () => {
    const mel = MELODIES['high voice (C5 to C6)'];
    for (const sens of [0.5, 1]) {
      const got = await detect(sing(mel, { noise: 0.1 }), sens);
      assert(got.length >= mel.length - 1, 'sensitivity ' + sens + ': only found ' + name(got));
      for (const m of got) assert(mel.includes(m), 'sensitivity ' + sens + ': ' + SC.midiName(m) + ' was not sung (' + name(got) + ')');
      assert.equal(autoTab(got).unplaced, 0, 'sensitivity ' + sens + ': ' + name(got));
    }
  });
  for (const label of ['low voice (A2 to A3)', 'middle voice (C4 to C5)', 'bass voice (D2 to A2)']) {
    await check('Breathy ' + label + ': every note found at the right pitch', async () => {
      const mel = MELODIES[label];
      for (const noise of [0.06, 0.08, 0.1]) assert.equal(name(await detect(sing(mel, { noise }), 1)), name(mel), 'noise ' + noise);
    });
  }
  await check('Breathy soprano and whistle: high notes not read an octave low', async () => {
    const sop = MELODIES['soprano (C6 to C7)'];
    for (const noise of [0.06, 0.08]) assert.equal(name(await detect(sing(sop, { noise }))), name(sop), 'soprano noise ' + noise);
    const wh = [84, 88, 91, 96, 93, 91];
    for (const noise of [0.06, 0.08]) assert.equal(name(await detect(sing(wh, { noise, harm: [1] }), 1)), name(wh), 'whistle noise ' + noise);
  });
  await check('Noise alone, with no singing, produces no notes', async () => {
    for (const sens of [0.5, 1]) {
      const x = sing([], { lead: 3, noise: 0.25 }); // breath and room noise only (no tone)
      assert.equal((await detect(x, sens)).length, 0, 'sensitivity ' + sens);
    }
  });

  /* ---- corrections survive detecting again ---- */
  await check('Detect again keeps a corrected note and does not refill around it', async () => {
    const fresh = [{ id: 'a', start: 0, end: 1, midi: 60 }, { id: 'b', start: 1, end: 2, midi: 62 }];
    const old = [{ id: 'x', start: 0.2, end: 0.8, midi: 72, edited: true, span: [0.1, 0.9] }];
    const out = SC.mergeKeepingEdits(fresh, old, []);
    assert(out.some((n) => n.id === 'x' && n.midi === 72 && n.edited));
    for (const n of out.filter((n) => !n.edited)) assert(n.end <= 0.1 + 1e-9 || n.start >= 0.9 - 1e-9, 'refilled ' + JSON.stringify(n));
  });

  /* ---- exports ---- */
  await check('MIDI export holds one note-on and note-off per note, shifted by the guitar octave', async () => {
    const notes = [{ start: 0, end: 0.5, midi: 72 }, { start: 0.5, end: 1, midi: 76 }];
    const b = SC.midiFile(notes, -1);
    assert.equal(String.fromCharCode(...b.slice(0, 4)), 'MThd');
    const ons = [], offs = [];
    for (let i = 0; i < b.length - 2; i++) { if (b[i] === 0x90 && b[i + 2] === 90) ons.push(b[i + 1]); if (b[i] === 0x80 && b[i + 2] === 0) offs.push(b[i + 1]); }
    assert.deepEqual(ons, [60, 64]); assert.deepEqual(offs.sort(), [60, 64]);
  });
  await check('WAV export round-trips sample count and rate', async () => {
    const buf = SC.encodeWav(SC.floatToInt16(new Float32Array(1000).fill(0.25)), 22050);
    const v = new DataView(buf);
    assert.equal(v.getUint32(24, true), 22050);
    assert.equal(v.getUint32(40, true), 2000);
  });

  console.log(count + ' detection and fingering checks: ALL PASSED');
})().catch((e) => { console.error('FAIL  ' + (e && e.message || e)); process.exit(1); });
