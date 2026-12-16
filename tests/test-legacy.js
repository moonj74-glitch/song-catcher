// Song Catcher 0.3.0: notes saved by version 0.1.0 (no spans) must keep trimming corrections.
const SC = require('../song-catcher/detect.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const overlaps = (n, a, b) => Math.min(n.end, b) - Math.max(n.start, a) > 1e-9;
// what detection finds every time
const fresh = () => [[0, .5, 60], [.6, 1, 62], [1.1, 1.6, 64], [1.7, 2.2, 65]].map(([s, e, m], i) => ({ id: 'f' + i, start: s, end: e, midi: m, span: [s, e], edited: false }));
// a version 0.1.0 note: no span field
const legacy = () => [[0, .5, 60], [.6, 1, 62], [1.1, 1.6, 64], [1.7, 2.2, 65]].map(([s, e, m], i) => ({ id: 'L' + i, start: s, end: e, midi: m, edited: false }));

// GPT's case: a legacy note is shortened AFTER upgrading. Before the fix, its span was taken from the
// shortened note, so Detect again refilled the trimmed part.
{
  const notes = legacy();
  SC.ensureSpans(notes); // migration, before editing
  const e4 = notes[2]; e4.end = 1.3; e4.edited = true; // trimmed 1.3-1.6 away by dragging
  const r = SC.mergeKeepingEdits(fresh(), notes, []);
  ok(!r.some((n) => !n.edited && overlaps(n, 1.1, 1.6)), 'Legacy note shortened after upgrade: Detect again does not refill the trimmed part (' + r.map((n) => `${SC.midiName(n.midi)}${n.edited ? '*' : ''} ${n.start}-${n.end}`).join(', ') + ')');
  ok(r.find((n) => n.edited).start === 1.1 && r.find((n) => n.edited).end === 1.3, 'The correction keeps its timing (1.1-1.3)');
}
// Same case WITHOUT the migration step reproduces the old bug (proves the test is meaningful)
{
  const notes = legacy();
  const e4 = notes[2]; e4.end = 1.3; e4.edited = true;
  const r = SC.mergeKeepingEdits(fresh(), notes, []);
  ok(r.some((n) => !n.edited && overlaps(n, 1.3, 1.6)), 'Control: without spans, the trimmed part WOULD be refilled (the reported bug)');
}
// A note already trimmed inside version 0.1.0 (original length never recorded)
{
  const notes = legacy();
  notes[2].end = 1.3; notes[2].edited = true; // trimmed in 0.1.0
  SC.ensureSpans(notes);
  ok(JSON.stringify(notes[2].span) === '[1,1.7]', 'Note trimmed in 0.1.0 is protected across the gaps to its neighbours (span ' + JSON.stringify(notes[2].span) + ')');
  const r = SC.mergeKeepingEdits(fresh(), notes, []);
  ok(!r.some((n) => !n.edited && overlaps(n, 1.3, 1.6)), 'Detect again does not refill the part trimmed in 0.1.0');
  ok(r.some((n) => n.midi === 60) && r.some((n) => n.midi === 62) && r.some((n) => n.midi === 65), 'Neighbouring notes are still detected');
}
// Unedited legacy notes get exactly their own extent; existing spans are never changed; idempotent
{
  const notes = legacy(); notes[1].span = [.55, 1.05];
  const given = SC.ensureSpans(notes);
  ok(given === 3 && JSON.stringify(notes[0].span) === '[0,0.5]' && JSON.stringify(notes[1].span) === '[0.55,1.05]', 'Unedited notes get their own extent; existing spans untouched');
  ok(SC.ensureSpans(notes) === 0, 'Running it again changes nothing');
}
// Edited note at the very start / end: widening is limited to 2 seconds
{
  const notes = [{ start: 5, end: 6, midi: 60, edited: true }];
  SC.ensureSpans(notes);
  ok(JSON.stringify(notes[0].span) === '[3,8]', 'Widening is limited to 2 s each side (' + JSON.stringify(notes[0].span) + ')');
}
// Damaged spans are treated as missing
{
  const n = { start: 1, end: 2, midi: 60, edited: false, span: ['x', 3] };
  ok(!SC.validSpan(n.span) && JSON.stringify(SC.protectedSpan(n)) === '[1,2]', 'Damaged span is ignored safely');
  SC.ensureSpans([n]); ok(JSON.stringify(n.span) === '[1,2]', 'Damaged span is replaced');
}
// Random trials: legacy notes migrated, then randomly trimmed/moved/deleted; detect again never overlaps or refills
{
  let bad = 0;
  for (let t = 0; t < 2000; t++) {
    const notes = legacy(); const cleared = [];
    SC.ensureSpans(notes);
    for (const n of notes) {
      const r = Math.random();
      if (r < .25) { n.end = +(n.start + (n.end - n.start) * Math.random() * .9 + .03).toFixed(3); n.edited = true; }
      else if (r < .4) { n.start = +(n.end - (n.end - n.start) * Math.random() * .9 - .03).toFixed(3); n.edited = true; }
      else if (r < .5) { n.midi += 1; n.edited = true; }
    }
    if (Math.random() < .3) { const i = Math.floor(Math.random() * notes.length); cleared.push(SC.protectedSpan(notes[i])); notes.splice(i, 1); }
    const r = SC.mergeKeepingEdits(fresh(), notes, cleared);
    const blocks = notes.filter((n) => n.edited).map(SC.protectedSpan).concat(cleared);
    for (const f of r.filter((n) => !n.edited)) if (blocks.some(([a, b]) => overlaps(f, a, b))) bad++;
    for (const e of notes.filter((n) => n.edited)) if (!r.some((x) => x.edited && x.start === e.start && x.end === e.end && x.midi === e.midi)) bad++;
  }
  ok(bad === 0, `Random trials on migrated legacy notes: no refill, no overlap, no lost correction (2000 trials, ${bad} problems)`);
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
