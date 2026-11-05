// Melody detection and guitar tab checks, in Node. Every recording here is synthesized in the test
// (a source-filter voice model, sine whistles, a creaky ending); nothing personal is read.
const assert = require('assert'), fs = require('fs'), vm = require('vm');
const SC = require('../song-catcher/detect.js');
const L = require('../song-catcher/songs.js');
let count = 0;
async function check(name, fn) { await fn(); count++; console.log('PASS  ' + name); }

const { SR, rng, sing, creakAfter, shape, twinkle } = require('./synth.js');
const midis = async (x, opts) => (await SC.analyze(x, SR, opts || {})).notes.map((n) => n.midi);
const placedPitch = (m, k, p) => m + 12 * k + 12 * (p.oct || 0);
const soundOf = (p, tuning) => (tuning || SC.STANDARD_TUNING)[p.s] + p.f;

/* The app's own guidance text, taken from app.js the same way the security checks load it. */
function appHarness() {
  const element = { style: {}, hidden: true, addEventListener() {}, getContext() { return {}; } };
  const ctx = { SC, TextEncoder, TextDecoder, Blob, File, Uint8Array, ArrayBuffer, DataView, Math, Date, console, structuredClone, setTimeout, clearTimeout, requestAnimationFrame() {}, devicePixelRatio: 1, matchMedia: () => ({ matches: false }), navigator: {}, location: { protocol: 'http:' }, atob, btoa, document: { readyState: 'loading', querySelector: () => element, addEventListener() {} } };
  ctx.window = { SongLib: L, SC, addEventListener() {} };
  const boot = "if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();";
  const src = fs.readFileSync(require.resolve('../song-catcher/app.js'), 'utf8');
  assert(src.includes(boot), 'app.js start-up line changed; update the test harness');
  vm.runInNewContext(src.replace(boot, 'window.tabTest={tabRangeNote};'), ctx);
  return ctx.window.tabTest;
}
const lbl = (v) => v === 0 ? 'as sung' : `${Math.abs(v)} octave${Math.abs(v) > 1 ? 's' : ''} ${v > 0 ? 'higher' : 'lower'}`;

(async () => {
  /* ---------- the guitar's reach ---------- */
  await check('Standard tuning to fret 15 reaches E2 to G5 and nothing outside it', () => {
    for (let m = 40; m <= 79; m++) assert(SC.positions(m, SC.STANDARD_TUNING, SC.MAX_FRET).length > 0, SC.midiName(m));
    assert.equal(SC.positions(39, SC.STANDARD_TUNING, SC.MAX_FRET).length, 0); assert.equal(SC.positions(80, SC.STANDARD_TUNING, SC.MAX_FRET).length, 0);
    const tr = SC.tabRange([39, 40, 79, 80], 0);
    assert.deepEqual(tr.out, [0, 3]); assert.equal(tr.low, 40); assert.equal(tr.high, 79);
  });
  await check('Any melody spanning no more than 27 half steps fits one octave setting', () => {
    for (let lo = 16; lo + 27 <= 103; lo++) {
      const ms = [lo, lo + 9, lo + 27];
      assert.equal(SC.tabRange(ms, SC.chooseOctaveShift(ms)).out.length, 0, SC.midiName(lo));
    }
  });

  /* ---------- the reported problem, reproduced ---------- */
  await check('Reproduced: a creak after the last sung note is read as C2, below the low E, and was a ?', async () => {
    const mel = shape.map((d) => 57 + d); // A3 to A4, a tenor
    const got = await midis(creakAfter(sing(mel)));
    assert.deepEqual(got.slice(0, mel.length), mel, 'the sung notes are found exactly');
    assert.equal(got.length, mel.length + 1); assert.equal(got[mel.length], 36); // C2, 65 Hz
    const k = SC.chooseOctaveShift(got);
    assert.equal(k, 0);
    // before this change the tab had no position for it: the red ?
    assert.equal(SC.fingerTab(got.map((m) => m + 12 * k))[mel.length], null);
    // now: played an octave up, marked, and nothing else in the tab moves
    const fr = SC.guitarTab(got, k);
    assert.equal(fr[mel.length].oct, 1);
    assert.equal(soundOf(fr[mel.length]), 48);
    assert.deepEqual(fr.slice(0, mel.length), SC.fingerTab(mel).map((p) => p));
    assert.equal(got[mel.length], 36, 'the note itself is untouched');
  });
  await check('Reproduced: A2 to A5 fits the guitar’s span but no single octave setting; the top note is marked ↓', () => {
    const wide = [45, 50, 57, 62, 69, 74, 81, 76, 69, 57, 45];
    const k = SC.chooseOctaveShift(wide);
    assert.equal(k, 0);
    assert.equal(SC.fingerTab(wide.map((m) => m + 12 * k)).filter((p) => !p).length, 1);
    const fr = SC.guitarTab(wide, k);
    assert(fr.every(Boolean));
    assert.equal(fr[6].oct, -1); assert.equal(soundOf(fr[6]), 69);
    assert.equal(fr.filter((p) => p.oct).length, 1);
  });

  /* ---------- detection accuracy on synthetic voices ---------- */
  for (const [name, mel, opts] of [
    ['Low male voice, D3 to D4, "ah", phone low cut', shape.map((d) => 50 + d), { hp: 250 }],
    ['Bass voice down to E2, "oo"', shape.map((d) => 40 + d), { vowel: 'oo', hp: 80 }],
    ['Female voice, C5 twinkle, "ee"', twinkle.map((d) => 72 + d), { vowel: 'ee' }],
    ['Whistle, D6 to D7, with breath noise', shape.map((d) => 86 + d), { whistle: true, vib: 0.05, noise: 0.03 }],
  ]) {
    await check(name + ': every note found at the sung pitch and placed on the guitar', async () => {
      const got = await midis(sing(mel, opts));
      assert.deepEqual(got, mel);
      const k = SC.chooseOctaveShift(got), fr = SC.guitarTab(got, k);
      fr.forEach((p, i) => { assert(p && !p.oct, 'note ' + i); assert.equal(soundOf(p), got[i] + 12 * k); });
    });
  }
  await check('Octave choice for whole melodies is unchanged: as sung, one lower, two lower', () => {
    assert.equal(SC.chooseOctaveShift(twinkle.map((d) => 48 + d)), 0);
    assert.equal(SC.chooseOctaveShift(twinkle.map((d) => 72 + d)), -1);
    assert.equal(SC.chooseOctaveShift(twinkle.map((d) => 84 + d)), -2);
    assert.equal(SC.chooseOctaveShift(twinkle.map((d) => 28 + d)), 1);
  });

  /* ---------- guitarTab rules ---------- */
  await check('When every note fits, the tab is exactly the existing fingering (no saved song changes)', () => {
    const r = rng(42);
    for (let t = 0; t < 400; t++) {
      const base = 30 + Math.floor(r() * 60), ms = Array.from({ length: 3 + Math.floor(r() * 25) }, () => base + Math.floor(r() * 20));
      const k = SC.chooseOctaveShift(ms);
      if (SC.tabRange(ms, k).out.length) continue;
      assert.deepEqual(SC.guitarTab(ms, k), SC.fingerTab(ms.map((m) => m + 12 * k)));
    }
  });
  await check('Every note gets a fret in standard tuning, at its own letter name, by the fewest octaves', () => {
    const r = rng(7);
    for (let t = 0; t < 300; t++) {
      const ms = Array.from({ length: 2 + Math.floor(r() * 30) }, () => 20 + Math.floor(r() * 90));
      const before = ms.slice();
      for (const k of [0, 1, -1, 2, -2]) {
        const fr = SC.guitarTab(ms, k);
        assert.deepEqual(ms, before, 'notes are never changed');
        fr.forEach((p, i) => {
          assert(p, 'placed');
          const sound = soundOf(p);
          assert.equal(sound, placedPitch(ms[i], k, p));
          assert.equal(((sound - ms[i]) % 12 + 12) % 12, 0, 'same letter name');
          const at = ms[i] + 12 * k;
          if (at >= 40 && at <= 79) assert(!p.oct);
          else assert.equal(Math.abs(p.oct), at < 40 ? Math.ceil((40 - at) / 12) : Math.ceil((at - 79) / 12));
        });
      }
    }
  });
  await check('A note no octave can reach stays null (shown as ?) with an unusual tuning', () => {
    const fr = SC.guitarTab([40, 47, 52], 0, [40], 5); // one string, five frets: E to A only
    assert.equal(fr[0].f, 0); assert.equal(fr[1], null); assert.equal(fr[2].oct, -1);
  });

  /* ---------- text tab export ---------- */
  await check('Text tab marks octave-moved notes with ^ or v and explains them; no ? in standard tuning', () => {
    const notes = [57, 59, 36, 81].map((m, i) => ({ midi: m, start: i, end: i + 0.5 }));
    const fr = SC.guitarTab(notes.map((n) => n.midi), 0);
    const txt = SC.textTab(notes, fr, 0);
    assert(!txt.includes('?'), txt);
    const lines = txt.split('\n'), names = lines.find((l) => l.startsWith('  A3'));
    const marks = lines[lines.findIndex((l) => l.startsWith('E|')) + 1];
    assert.equal(marks[names.indexOf('C2')], '^'); assert.equal(marks[names.indexOf('A5')], 'v');
    assert.match(txt, /\^ under a note: the guitar plays it an octave higher/);
    assert.match(txt, /Sung notes:\n {2}A3 B3 C2 A5/);
    const plain = SC.textTab(notes.slice(0, 2), SC.guitarTab([57, 59], 0), 0);
    assert(!/\^|under a note/.test(plain), 'nothing extra when every note fits');
    assert.equal(plain, SC.textTab(notes.slice(0, 2), SC.fingerTab([57, 59]), 0));
  });

  /* ---------- the guidance shown above the tab ---------- */
  const { tabRangeNote } = appHarness();
  await check('Guidance names the low note, its time, the arrow, and what to do about a creak', () => {
    const notes = [57, 59, 61, 36].map((m, i) => ({ midi: m, start: 64 + i * 0.5, end: 64.4 + i * 0.5 }));
    const fr = SC.guitarTab(notes.map((n) => n.midi), 0);
    const s = tabRangeNote(notes, fr, 0, lbl);
    assert.match(s, /^1 note \(C2 at 1:05\) is below what the guitar can reach at this setting \(as sung\): sung notes from E2 to G5/);
    assert.match(s, /↑ means play it an octave higher/);
    assert.match(s, /kept exactly as found/);
    assert.match(s, /creak, breath or background noise/);
    assert.match(s, /Choosing “1 octave higher” under Guitar plays would place it as sung/);
    assert(!/as \?/.test(s));
    assert.equal(tabRangeNote(notes.slice(0, 3), SC.guitarTab([57, 59, 61], 0), 0, lbl), '', 'nothing to say when all notes fit');
  });
  await check('Guidance for a high note says above, and offers no creak advice', () => {
    const notes = [45, 69, 81].map((m, i) => ({ midi: m, start: i, end: i + 0.4 }));
    const s = tabRangeNote(notes, SC.guitarTab(notes.map((n) => n.midi), 0), 0, lbl);
    assert.match(s, /^1 note \(A5 at 0:02\) is above what the guitar can reach/);
    assert(!/creak/.test(s));
    assert.match(s, /Choosing “1 octave lower” under Guitar plays would place it as sung \(other notes may then move out of range\)/);
  });

  console.log(count + ' detection and tab checks: ALL PASSED');
})().catch((e) => { console.error(e.stack || e); process.exitCode = 1; });
