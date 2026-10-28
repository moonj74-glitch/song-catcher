const SC = require('../song-catcher/detect.js');
const { voice, SR } = require('./synth.js');
const name = (ns) => ns.map((n) => SC.midiName(n.midi)).join(' ');
let fails = 0;
async function check(label, x, expect, extra) {
  const t0 = Date.now();
  const r = await SC.analyze(x, SR, {});
  const got = name(r.notes);
  const ok = got === expect;
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  (${Date.now() - t0} ms, tuning ${r.tuningCents}c)\n      expected: ${expect}\n      got:      ${got}`);
  if (extra) extra(r);
  return r;
}
(async () => {
  const s = (midi, dur, o = {}) => Object.assign({ midi, dur, gap: 0.08 }, o);
  await check('Scale C4-G4 with gaps', voice([s(60, .4), s(62, .4), s(64, .4), s(65, .4), s(67, .6)]), 'C4 D4 E4 F4 G4');
  await check('Legato steps, no gaps', voice([s(57, .35, { gap: 0 }), s(59, .35, { gap: 0 }), s(60, .35, { gap: 0 }), s(62, .5, { gap: 0 })]), 'A3 B3 C4 D4');
  await check('Repeated note, loudness dips only', voice([s(64, 1.2, { gap: 0, dip: [0.4, 0.8] })]), 'E4 E4 E4');
  await check('Wide vibrato held A3', voice([s(57, 1.6, { vib: 0.45 })]), 'A3');
  await check('Slide C4 -> E4 then held', voice([s(60, 0.6, { gap: 0, slideTo: 64, slideDur: 0.15 }), s(64, 0.6)]), 'C4 E4');
  await check('Singer 30 cents sharp', voice([s(62, .4, { cents: 30 }), s(64, .4, { cents: 30 }), s(66, .4, { cents: 30 }), s(67, .5, { cents: 30 })]), 'D4 E4 F#4 G4',
    (r) => console.log('      tuning offset reported:', r.tuningCents));
  await check('Low male phrase', voice([s(45, .4), s(48, .4), s(50, .4), s(52, .6)]), 'A2 C3 D3 E3');
  const wh = await check('Whistle (pure tone, high)', voice([s(84, .3), s(86, .3), s(88, .3), s(91, .5)], { harm: [1] }), 'C6 D6 E6 G6');
  console.log('      octave shift chosen for whistle:', SC.chooseOctaveShift(wh.notes.map((n) => n.midi)));
  await check('Background noise (SNR ~18 dB)', voice([s(60, .4), s(64, .4), s(67, .4), s(72, .6)], { noise: 0.03 }), 'C4 E4 G4 C5');
  await check('Quiet hum (amp 0.15)', voice([s(55, .4, { amp: .15 }), s(57, .4, { amp: .15 }), s(59, .6, { amp: .15 })], { harm: [1, .3, .1] }), 'G3 A3 B3');
  // fingering
  const melody = [64, 66, 67, 69, 71, 69, 67, 66, 64];
  const tab = SC.fingerTab(melody);
  console.log('Tab for E4 F#4 G4 A4 B4 A4 G4 F#4 E4:', tab.map((p) => p ? `${SC.STRING_LABELS[p.s]}${p.f}` : '?').join(' '));
  const low = SC.fingerTab([40, 43, 45, 47, 48]);
  console.log('Tab for E2 G2 A2 B2 C3:', low.map((p) => p ? `${SC.STRING_LABELS[p.s]}${p.f}` : '?').join(' '));
  const mid = SC.midiFile([{ start: 0, end: .5, midi: 60 }, { start: .5, end: 1, midi: 64 }]);
  console.log('MIDI bytes:', mid.length, 'header ok:', String.fromCharCode(...mid.slice(0, 4)) === 'MThd');
  console.log(SC.textTab([{ midi: 64 }, { midi: 67 }, { midi: 69 }], SC.fingerTab([64, 67, 69]), 0));
  // merge keeping edits
  const old = [{ start: 0, end: .5, midi: 61, edited: true }, { start: .6, end: 1, midi: 62, edited: false }];
  const fresh = [{ start: 0, end: .5, midi: 60 }, { start: .6, end: 1, midi: 63 }];
  const merged = SC.mergeKeepingEdits(fresh, old);
  const okm = merged.length === 2 && merged[0].midi === 61 && merged[1].midi === 63;
  if (!okm) fails++;
  console.log(`${okm ? 'PASS' : 'FAIL'}  Re-analysis keeps edited notes`);
  // speed
  const long = voice(Array.from({ length: 60 }, (_, i) => s(55 + (i % 8), 0.5)));
  const t0 = Date.now(); await SC.analyze(long, SR, {}); console.log(`Speed: ${(long.length / SR).toFixed(0)} s of audio analysed in ${Date.now() - t0} ms`);
  // Which notes the tab cannot show, and why (high whistles)
  const ok = (c, m) => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); };
  const whistle = [96, 98, 100, 101, 103, 104]; // C7 D7 E7 F7 G7 G#7
  const w2 = SC.tabRange(whistle, -2);
  ok(w2.out.join() === '5' && SC.midiName(w2.high) === 'G7' && w2.others.length === 0 && SC.fingerTab(whistle.map((m) => m - 24))[5] === null,
    'Two octaves down the tab reaches whistled notes up to G7; a detected G#7 cannot be placed by any octave setting, and the report says so');
  const mixed = [60, 64, 67, 98, 100]; // a sung C4 E4 G4, then a whistled D7 E7
  const km = SC.chooseOctaveShift(mixed), wm = SC.tabRange(mixed, km);
  ok(km === -2 && wm.out.join() === '0' && SC.midiName(wm.low) === 'E4' && wm.others.join() === '0,1,-1',
    `Mixed melody: the automatic setting (two octaves down) places the whistled notes but not the sung C4; the report names it and the settings that would place it (${JSON.stringify(wm)})`);
  ok(SC.tabRange([60, 64, 67], 0).out.length === 0 && SC.tabRange([60, 64, 67], 0).others.length === 0, 'Notes within reach report nothing');

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
