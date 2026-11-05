// Melody detection and guitar tab: synthetic voices with known notes through the real code.
// Pure Node; no browser, microphone or personal recordings.
'use strict';
const assert = require('assert');
const SC = require('../song-catcher/detect.js');
const { render, VOICE, WEAK_FUNDAMENTAL, tuneAt } = require('./synth.js');

let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }
async function detect(melody, opts) {
  const { samples, sr } = render(melody, opts);
  return SC.analyze(samples, sr, { sensitivity: 0.5 });
}
const midis = (r) => r.notes.map((n) => n.midi);
const weights = (r) => r.notes.map((n) => n.end - n.start);
function tab(r) {
  const k = SC.chooseOctaveShift(midis(r), null, null, weights(r));
  return { k, frets: SC.fingerTab(midis(r).map((m) => m + 12 * k)) };
}

(async () => {
  // 1. Detection finds the sung notes across voices and registers, with no "?" in the tab.
  const cases = [
    ['pure tone, C4', tuneAt(60), {}],
    ['voice with vibrato, C4', tuneAt(60), { harm: VOICE, vib: 0.006 }],
    ['voice, C3', tuneAt(48), { harm: VOICE, vib: 0.006 }],
    ['weak-fundamental hum, A2', tuneAt(45), { harm: WEAK_FUNDAMENTAL, vib: 0.004 }],
    ['low hum, E2 (lowest guitar string)', tuneAt(40), { harm: VOICE, vib: 0.004 }],
    ['very low hum, C2 (needs an octave up)', tuneAt(36), { harm: VOICE, vib: 0.004 }],
    ['whistle, C6', tuneAt(84), {}],
    ['whistle, C7', tuneAt(96), {}],
    ['voice with breath noise, C4', tuneAt(60), { harm: VOICE, vib: 0.006, noise: 0.05 }],
    ['two-octave melody C3 to C5', [48, 52, 55, 60, 64, 67, 72, 67, 60, 48], { harm: VOICE }],
  ];
  for (const [name, melody, opts] of cases) {
    await check(`detects ${name} exactly and the tab places every note`, async () => {
      const r = await detect(melody, opts);
      assert.deepStrictEqual(midis(r), melody);
      assert.strictEqual(r.background, 0, 'nothing is treated as background');
      const t = tab(r);
      assert.ok(t.frets.every(Boolean), 'no ? in the tab');
      t.frets.forEach((p, i) => assert.strictEqual(SC.STANDARD_TUNING[p.s] + p.f, melody[i] + 12 * t.k, 'string and fret sound the note'));
    });
  }

  // 2. The reported "?" problem: a steady background hum in the pauses.
  for (const [name, melody, opts] of [
    ['high voice (C5) with 60 Hz hum', tuneAt(72), { harm: VOICE, vib: 0.006, hum: 0.04, gap: 0.3 }],
    ['high voice (C5) with louder 60 Hz hum', tuneAt(72), { harm: VOICE, vib: 0.006, hum: 0.08, gap: 0.3 }],
    ['whistle (C6) with 60 Hz hum', tuneAt(84), { hum: 0.08, gap: 0.3 }],
    ['voice (C4) with 60 Hz hum before and between notes', tuneAt(60), { harm: VOICE, vib: 0.006, hum: 0.05, gap: 0.3, lead: 0.6 }],
  ]) {
    await check(`background hum is ignored: ${name}`, async () => {
      const r = await detect(melody, opts);
      assert.deepStrictEqual(midis(r), melody, 'only the sung notes');
      assert.ok(r.background >= 1, 'the ignored background pieces are counted for the person');
      assert.ok(tab(r).frets.every(Boolean), 'no ? in the tab');
    });
  }
  await check('the background filter keeps a quiet low sung note that has natural vibrato', async () => {
    const melody = [60, 62, 64, 65, 67, 48];
    const r = await detect(melody, { harm: VOICE, vib: 0.008, levels: [0.3, 0.3, 0.3, 0.3, 0.3, 0.06] });
    assert.deepStrictEqual(midis(r), melody);
    assert.strictEqual(r.background, 0);
  });
  await check('a recording that is only a steady tone is not emptied (no melody to compare with)', async () => {
    const r = await detect([47, 47, 47], {});
    assert.deepStrictEqual(midis(r), [47, 47, 47]);
  });

  // 3. Octave choice: weights only matter when no setting places every note.
  await check('automatic octave: unchanged whenever some setting places every note', () => {
    const songs = [[60, 62, 64], [36, 38, 40], [84, 86, 91], [40, 79], [96, 98, 103], [48, 52, 55, 60, 64, 67, 72]];
    for (const ms of songs) {
      const w = ms.map((_, i) => 0.1 + i);
      assert.strictEqual(SC.chooseOctaveShift(ms, null, null, w), SC.chooseOctaveShift(ms), ms.join(','));
    }
  });
  await check('automatic octave: stray short readings cannot push the melody off the tab', () => {
    const ms = [84, 35, 86, 35, 88, 35, 89, 35, 91]; // whistle with short low strays
    const w = ms.map((m) => (m < 40 ? 0.1 : 0.45));
    const k = SC.chooseOctaveShift(ms, null, null, w);
    assert.strictEqual(k, -2);
    assert.ok(ms.filter((m) => m > 40).every((m) => SC.positions(m + 12 * k, SC.STANDARD_TUNING, SC.MAX_FRET).length));
    assert.strictEqual(SC.chooseOctaveShift(ms, null, null, [1, 2]), SC.chooseOctaveShift(ms), 'mismatched weights are ignored');
  });
  await check('tab range explains notes no setting can place and names the settings that can', () => {
    const tr = SC.tabRange([60, 104], 0);
    assert.deepStrictEqual(tr.out, [1]);
    assert.strictEqual(SC.midiName(tr.low), 'E2');
    assert.strictEqual(SC.midiName(tr.high), 'G5');
    assert.deepStrictEqual(tr.others, [], 'G#7 is out of reach even two octaves down');
    assert.deepStrictEqual(SC.tabRange([84, 86], 0).others, [-1, -2]);
  });
  await check('text tab marks an unplaceable note with ? on the top line only and keeps its name', () => {
    const notes = [{ midi: 64 }, { midi: 104 }];
    const t = SC.textTab(notes, SC.fingerTab([64, 104]), 0);
    const lines = t.split('\n');
    assert.ok(/G#7/.test(t));
    assert.ok(lines.find((l) => l.startsWith('e|')).includes('?'));
    assert.ok(!lines.filter((l) => /^[BGDAE]\|/.test(l)).some((l) => l.includes('?')));
  });
  await check('fingering keeps a stepwise melody within a small hand position', () => {
    const ms = [55, 57, 59, 60, 62, 64, 65, 67];
    const f = SC.fingerTab(ms);
    const fr = f.filter((p) => p.f > 0).map((p) => p.f);
    assert.ok(Math.max(...fr) - Math.min(...fr) <= 4, JSON.stringify(f));
  });
  await check('MIDI export keeps every note, including ones the tab cannot show', () => {
    const notes = [{ start: 0, end: 0.5, midi: 60 }, { start: 0.5, end: 1, midi: 104 }];
    const bytes = Buffer.from(SC.midiFile(notes, 0));
    assert.strictEqual(bytes.slice(0, 4).toString(), 'MThd');
    assert.ok(bytes.includes(Buffer.from([0x90, 60])) || bytes.includes(Buffer.from([60])));
    assert.ok(bytes.includes(104));
  });
  await check('detecting again keeps every note the person checked', async () => {
    const r = await detect(tuneAt(60), { harm: VOICE, vib: 0.006 });
    const old = r.notes.map((n, i) => (i === 2 ? { ...n, midi: 70, edited: true } : n));
    const fresh = (await detect(tuneAt(60), { harm: VOICE, vib: 0.006 })).notes;
    const merged = SC.mergeKeepingEdits(fresh, old, []);
    const kept = merged.find((n) => n.edited);
    assert.ok(kept && kept.midi === 70 && kept.start === old[2].start && kept.end === old[2].end);
    assert.strictEqual(merged.length, fresh.length);
  });
  console.log(count + ' detection and tab checks: ALL PASSED');
})().catch((e) => { console.error(e.stack); process.exitCode = 1; });
