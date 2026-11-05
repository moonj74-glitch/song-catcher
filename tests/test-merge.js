const SC = require('../song-catcher/detect.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const N = (id, start, end, midi, edited, span) => ({ id, start, end, midi, edited: !!edited, span: span || [start, end] });
const overlaps = (a, b) => Math.min(a.end, b[1]) - Math.max(a.start, b[0]) > 1e-9;

// Detection found: C4 0-0.5, D4 0.6-1.0, E4 1.1-1.6, F4 1.7-2.2
const fresh = () => [N('f1', 0, .5, 60), N('f2', .6, 1, 62), N('f3', 1.1, 1.6, 64), N('f4', 1.7, 2.2, 65)];

// 1. GPT case: a deleted note must not come back
let notes = fresh(); const cleared = [];
const del = notes.splice(1, 1)[0]; cleared.push(SC.protectedSpan(del));
let r = SC.mergeKeepingEdits(fresh(), notes, cleared);
ok(!r.some((n) => overlaps(n, [.6, 1])), 'Deleted note does not return on Detect again');
ok(r.length === 3, 'Other notes are still detected (' + r.map((n) => SC.midiName(n.midi)).join(' ') + ')');

// 2. GPT case: shortened checked note must not be overlapped by a fresh note
notes = fresh(); notes[2] = Object.assign(notes[2], { end: 1.3, edited: true }); // E4 trimmed from 1.1-1.6 to 1.1-1.3
r = SC.mergeKeepingEdits(fresh(), notes, []);
const e4 = r.filter((n) => n.edited);
ok(e4.length === 1 && e4[0].start === 1.1 && e4[0].end === 1.3, 'Shortened checked note keeps its corrected timing (1.1-1.3)');
ok(!r.some((n) => !n.edited && overlaps(n, [1.1, 1.3])), 'No fresh note overlaps the shortened checked note');
ok(!r.some((n) => !n.edited && overlaps(n, [1.3, 1.6])), 'The trimmed-away part is not refilled');

// 3. checked note moved in pitch keeps its pitch
notes = fresh(); notes[0] = Object.assign(notes[0], { midi: 61, edited: true });
r = SC.mergeKeepingEdits(fresh(), notes, []);
ok(r[0].midi === 61 && r.filter((n) => overlaps(n, [0, .5])).length === 1, 'Pitch correction kept and not doubled');

// 4. fresh note that only partly overlaps a protected stretch is trimmed, not dropped or overlapping
notes = [N('k', 0.5, 0.9, 62, true)];
r = SC.mergeKeepingEdits([N('x', 0.3, 1.4, 64)], notes, []);
const x = r.filter((n) => !n.edited);
ok(x.length === 2 && x[0].end <= 0.5 && x[1].start >= 0.9, 'Partly overlapping fresh note is cut around the correction (' + x.map((n) => n.start + '-' + n.end).join(', ') + ')');

// 5. tiny leftovers are dropped
r = SC.mergeKeepingEdits([N('y', 0.47, 0.95, 64)], notes, []);
ok(r.filter((n) => !n.edited).length === 0, 'Slivers shorter than 60 ms are dropped');

// 6. general invariant over random trials
let bad = 0;
for (let t = 0; t < 2000; t++) {
  const fr = [], old = [], cl = [];
  let c = 0; for (let i = 0; i < 8; i++) { const s = c + Math.random() * .2, e = s + .05 + Math.random() * .6; fr.push(N('f' + i, +s.toFixed(3), +e.toFixed(3), 60 + i)); c = e; }
  c = 0; for (let i = 0; i < 4; i++) { const s = c + Math.random() * .5, e = s + .05 + Math.random() * .5; const sp = [Math.max(0, s - Math.random() * .2), e + Math.random() * .2]; old.push(N('o' + i, +s.toFixed(3), +e.toFixed(3), 70, true, sp)); c = sp[1]; }
  for (let i = 0; i < 2; i++) { const s = Math.random() * 3; cl.push([s, s + Math.random() * .4]); }
  const res = SC.mergeKeepingEdits(fr, old, cl);
  const blocks = old.map(SC.protectedSpan).concat(cl);
  for (const n of res) if (!n.edited && blocks.some((b) => overlaps(n, b))) bad++;
  for (const o of old) if (!res.includes(o)) bad++;
}
ok(bad === 0, 'Random trials: fresh notes never overlap corrections or deletions, corrections never lost (2000 trials)');

// CRC
const enc = new TextEncoder();
ok(SC.crc32(enc.encode('123456789')) === 0xcbf43926, 'Check value (CRC-32) matches the standard test value');
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
