// Pure Node checks for melody detection, octave choice and guitar fingering. Synthetic tones only; no browser, no personal files.
const assert = require('assert');
const SC = require('../song-catcher/detect.js');
let count = 0;
const check = (name, fn) => { fn(); count++; console.log('PASS  ' + name); };
const asyncCheck = async (name, fn) => { await fn(); count++; console.log('PASS  ' + name); };
const sr = 16000, hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
function build(midis, o = {}) {
  const d = o.d || 0.4, gap = o.gap == null ? 0.25 : o.gap, harm = o.harm || [1, 0.5, 0.3, 0.15];
  const x = new Float32Array(Math.ceil((midis.length * (d + gap) + 0.4) * sr)); let t0 = 0.15;
  for (const m of midis) {
    const f = hz(m), len = Math.floor(d * sr);
    for (let i = 0; i < len; i++) { const t = i / sr, env = Math.min(1, i / 300, (len - i) / 300); let v = 0; harm.forEach((a, h) => { v += a * Math.sin(2 * Math.PI * f * (h + 1) * t); }); x[Math.floor(t0 * sr) + i] += 0.3 * env * v; }
    t0 += d + gap;
  }
  if (o.hum) for (let i = 0; i < x.length; i++) { const t = i / sr; x[i] += o.humAmp * (Math.sin(2 * Math.PI * o.hum * t) + 0.5 * Math.sin(2 * Math.PI * 2 * o.hum * t) + 0.25 * Math.sin(2 * Math.PI * 3 * o.hum * t)); }
  return x;
}
const names = (ms) => ms.map((m) => SC.midiName(m)).join(' ');
const tab = (midis) => { const k = SC.chooseOctaveShift(midis); return { k, frets: SC.fingerTabFolded(midis.map((m) => m + 12 * k)) }; };
(async () => {
  const female = [72, 74, 76, 79, 81, 79, 76, 74, 72], male = [45, 47, 48, 50, 52, 50, 48, 47, 45], mid = [57, 59, 60, 62, 64, 62, 60, 59, 57];
  for (const [label, mel] of [['male range (A2-E3)', male], ['middle range (A3-E4)', mid], ['female range (C5-A5)', female]]) {
    await asyncCheck('Clean ' + label + ' is detected exactly and every note is playable', async () => {
      const r = await SC.analyze(build(mel), sr, {}); assert.deepEqual(r.notes.map((n) => n.midi), mel);
      const { frets } = tab(r.notes.map((n) => n.midi)); assert.ok(frets.every((p) => p && p.fold === 0), 'every note has an unmarked position');
    });
    for (const f of [50, 60]) await asyncCheck(label + ' with audible ' + f + ' Hz mains hum gives the same notes (regression: hum was read as B1 notes)', async () => {
      const r = await SC.analyze(build(mel, { hum: f, humAmp: 0.03 }), sr, {}); assert.deepEqual(r.notes.map((n) => n.midi), mel);
    });
  }
  await asyncCheck('Hum in long gaps between phrases adds no notes', async () => {
    const r = await SC.analyze(build(female, { hum: 60, humAmp: 0.04, gap: 0.6 }), sr, {}); assert.deepEqual(r.notes.map((n) => n.midi), female);
  });
  // 100 and 120 Hz (twice the mains frequency) fall inside the guitar's range, so they cannot
  // be cut off by the pitch floor: they must be recognised as steady, quiet hum instead.
  for (const [label, mel] of [['male', male], ['middle', mid], ['female', female]]) {
    for (const [f, amp] of [[100, 0.04], [120, 0.04], [100, 0.03], [120, 0.03], [150, 0.03], [180, 0.03]]) {
      await asyncCheck(label + ' melody with ' + f + ' Hz hum at ' + amp + ' gives the same notes and the same octave setting', async () => {
        const r = await SC.analyze(build(mel, { hum: f, humAmp: amp }), sr, {}); const got = r.notes.map((n) => n.midi);
        assert.deepEqual(got, mel); assert.equal(SC.chooseOctaveShift(got), SC.chooseOctaveShift(mel));
      });
    }
  }
  // The filter must not eat quiet singing. A soft note that swells and fades, one that is not at a
  // mains pitch, and one only a little quieter than the rest all stay.
  await asyncCheck('Soft singing is not mistaken for hum (swelling note, off-mains pitch, mains pitch only slightly quieter)', async () => {
    const mel = [69, 71, 72, 74, 76, 74, 72, 71, 69], x = build(mel, { gap: 0.3 });
    const scale = (i0, i1, g, shape) => { for (let i = Math.floor(i0 * sr); i < Math.floor(i1 * sr); i++) x[i] *= shape ? g * (0.6 + 0.4 * Math.sin(Math.PI * (i / sr - i0) / (i1 - i0))) : g; };
    // note 3 (index 2) starts at 0.15 + 2 * 0.7 and lasts 0.4 s: make it 0.15 times as loud and swelling
    scale(0.15 + 2 * 0.7, 0.15 + 2 * 0.7 + 0.4, 0.15, true);
    // note 5 (index 4): 0.2 times as loud and flat (the quietest flat one, but not at a mains pitch: E5 = 659 Hz)
    scale(0.15 + 4 * 0.7, 0.15 + 4 * 0.7 + 0.4, 0.2, false);
    const got = (await SC.analyze(x, sr, {})).notes.map((n) => n.midi); assert.deepEqual(got, mel);
  });
  await asyncCheck('A flat sung note on a mains pitch (D3 = 147 Hz, near 150) at half loudness is kept: only notes far quieter than the song count as hum', async () => {
    const mel = [50, 52, 53, 55, 57, 55, 53, 52, 50], x = build(mel, { gap: 0.3 });
    for (const i of [0, 8]) for (let k = Math.floor((0.15 + 0.7 * i) * sr); k < Math.floor((0.15 + 0.7 * i + 0.4) * sr); k++) x[k] *= 0.5;
    const r = await SC.analyze(x, sr, {}); assert.deepEqual(r.notes.map((n) => n.midi), mel);
  });
  await asyncCheck('Weak-fundamental tones keep their octave', async () => {
    const r = await SC.analyze(build(mid, { harm: [0.25, 1, 0.5, 0.3, 0.15] }), sr, {}); assert.deepEqual(r.notes.map((n) => n.midi), mid);
  });
  await asyncCheck('The lowest bass notes (D2, E2) are still detected', async () => {
    const r = await SC.analyze(build([38, 40, 43, 40, 38]), sr, {}); assert.deepEqual(r.notes.map((n) => n.midi), [38, 40, 43, 40, 38]);
  });
  check('The octave setting follows the real melody: female C5-A5 plays an octave lower', () => assert.equal(SC.chooseOctaveShift(female), -1));
  check('A melody inside the guitar range needs no shift', () => assert.equal(SC.chooseOctaveShift(mid), 0));
  check('Every sung note from E2 to G5 has a string position at shift 0', () => {
    for (let m = 40; m <= 79; m++) assert.ok(SC.positions(m, SC.STANDARD_TUNING, SC.MAX_FRET).length, SC.midiName(m));
  });
  check('Notes outside E2-G5 have no position (these are the notes that used to show ?)', () => {
    for (const m of [35, 39, 80, 90]) assert.equal(SC.positions(m, SC.STANDARD_TUNING, SC.MAX_FRET).length, 0, SC.midiName(m));
  });
  check('tabRange names the unplayable notes and the octave settings that would place them', () => {
    const r = SC.tabRange([35, 60, 62], 0); assert.deepEqual(r.out, [0]); assert.equal(r.low, 40); assert.equal(r.high, 79); assert.deepEqual(r.others, [1, 2]);
  });
  check('A melody wider than the guitar gets marked octave-away positions instead of a bare ?', () => {
    const wide = [38, 50, 62, 74, 86];   // D2 to D6: no single octave setting fits all
    assert.equal(SC.tabRange(wide, SC.chooseOctaveShift(wide)).others.length, 0);
    const { k, frets } = tab(wide); assert.ok(frets.every((p) => p), 'no note is left without a position');
    const folded = frets.filter((p) => p.fold); assert.ok(folded.length >= 1);
    frets.forEach((p, i) => { const sounding = SC.STANDARD_TUNING[p.s] + p.f; assert.equal(sounding, wide[i] + 12 * k + 12 * p.fold, 'the marked position is exactly the stated number of octaves away'); });
  });
  check('Positions that need no folding are identical to the plain fingering', () => {
    const plain = SC.fingerTab(mid), folded = SC.fingerTabFolded(mid);
    plain.forEach((p, i) => { assert.equal(folded[i].s, p.s); assert.equal(folded[i].f, p.f); assert.equal(folded[i].fold, 0); });
  });
  check('The text tab marks octave-away notes with ^ or v and explains the mark', () => {
    const notes = [35, 60, 100].map((m) => ({ midi: m })), frets = SC.fingerTabFolded([35, 60, 100]);
    const t = SC.textTab(notes, frets, 0); assert.ok(/\^|v/.test(t.split('Sung notes')[1]), 'marker present'); assert.ok(/octave higher \(\^\) or lower \(v\)/.test(t), 'legend present');
  });
  check('The text tab of an all-playable melody has no legend and no marker', () => {
    const notes = mid.map((m) => ({ midi: m })), t = SC.textTab(notes, SC.fingerTabFolded(mid), 0); assert.ok(!/octave higher/.test(t)); assert.ok(!/\?/.test(t));
  });
  console.log(count + ' tab and detection checks: ALL PASSED');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
