// Centre focus (SC.centreFocus): the first step toward splitting a full song's voice from its accompaniment.
// Synthetic stereo only: a melody mixed to the centre over louder accompaniment panned to the sides. Not a real song.
const SC = require('../song-catcher/detect.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fails++; };
const names = (r) => r.notes.map((n) => SC.midiName(n.midi)).join(' ');
const SR = 22050, hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
// notes: [[midi, start, end], ...]; a voice-like tone with three harmonics and 20 ms fades
function tones(notes, len, amp) {
  const x = new Float32Array(Math.round(len * SR));
  for (const [m, a, b] of notes) {
    const f = hz(m);
    for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) {
      const t = i / SR, env = Math.min(1, (t - a) / 0.02, (b - t) / 0.02), ph = 2 * Math.PI * f * t;
      x[i] += amp * env * (Math.sin(ph) + 0.3 * Math.sin(2 * ph) + 0.1 * Math.sin(3 * ph));
    }
  }
  return x;
}
const melody = [60, 62, 64, 65, 67, 64, 60], want = melody.map(SC.midiName).join(' ');
const voice = tones(melody.map((m, i) => [m, 0.1 + i * 0.45, 0.5 + i * 0.45]), 3.6, 0.2);
// accompaniment: held chord tones, louder than the voice, one set hard left and one hard right. The two sides share no
// pitch or harmonic: a tone both sides double (A2's octave left, A3 right) is centre to this method and stays in.
const left = tones([[45, 0, 1.8], [52, 0, 1.8], [41, 1.8, 3.6], [48, 1.8, 3.6]], 3.6, 0.3);
const right = tones([[49, 0, 1.8], [56, 0, 1.8], [56, 1.8, 3.6], [63, 1.8, 3.6]], 3.6, 0.3);
const L = voice.map((v, i) => v + left[i]), R = voice.map((v, i) => v + right[i]);
const L0 = L.slice(), R0 = R.slice();

(async () => {
  const mixed = names(await SC.analyze(SC.mixToMono([L, R]), SR, {}));
  const focused = names(await SC.analyze(await SC.centreFocus(L, R), SR, {}));
  ok(mixed !== want, `Without centre focus the accompaniment gets in the way: ${mixed}`);
  ok(focused === want, `With centre focus the centred melody is found: ${focused}`);
  ok(L.every((v, i) => v === L0[i]) && R.every((v, i) => v === R0[i]), 'The original channels are never changed');

  const same = await SC.centreFocus(voice, voice);
  let err = 0; for (let i = 0; i < voice.length; i++) err = Math.max(err, Math.abs(same[i] - voice[i]));
  ok(err < 1e-6, `Audio that is the same in both channels comes back unchanged (largest difference ${err.toExponential(1)})`);
  const sides = await SC.centreFocus(left, right);
  let e = 0, e0 = 0; for (let i = 0; i < sides.length; i++) { e += sides[i] * sides[i]; e0 += (left[i] + right[i]) * (left[i] + right[i]) / 4; }
  ok(e < 0.01 * e0, `Accompaniment only at the sides is almost all removed (${(100 * e / e0).toFixed(2)} % of its energy left)`);
  const odd = await SC.centreFocus(new Float32Array(1000).fill(0.1), new Float32Array(1000).fill(0.1));
  ok(odd.length === 1000 && Math.abs(odd[500] - 0.1) < 1e-6, 'A clip shorter than one analysis piece still comes back whole');
  const long = new Float32Array(48000 * 60), t0 = performance.now();
  let ticks = 0, last = 0, gap = 0, lt = performance.now(); const clock = setInterval(() => { const x = performance.now(); gap = Math.max(gap, x - lt); lt = x; ticks++; }, 0);
  const out = await SC.centreFocus(long, long, { sr: 48000, onProgress: (p) => { last = p; } }), ms = Math.round(performance.now() - t0);
  clearInterval(clock);
  const tc = performance.now(); await SC.chordTrack(out, 48000); const msc = Math.round(performance.now() - tc);
  ok(out.length === long.length && ticks > 5 && last > 0.9 && gap < 1500, `A minute of 48 kHz stereo: centre focus ${ms} ms, chord track ${msc} ms (no time limit: the PC may be busy); the page got ${ticks} turns meanwhile, the longest wait ${Math.round(gap)} ms (aim 40, limit 1500 for a busy PC), and progress reached ${Math.round(last * 100)} %`);
  let calls = 0; const stop = await SC.centreFocus(long, long, { sr: 48000, shouldCancel: () => ++calls > 2 }).then(() => 'finished', (e) => e.message);
  ok(stop === 'Analysis cancelled', `Leaving the idea stops the work part way (${stop})`);

  // ---------- a short full song: centred melody over a chord progression spread across both sides ----------
  const prog = [['C', [48, 52, 55]], ['Am', [45, 48, 52]], ['F', [41, 45, 48]], ['G', [43, 47, 50]]], bar = 2, len = 8.4; // root, third, fifth
  const sideL = [], sideR = [];
  prog.forEach(([, [a, b, c]], i) => { const t0 = 0.2 + i * bar, t1 = t0 + bar; sideL.push([a, t0, t1], [c, t0, t1]); sideR.push([b, t0, t1]); }); // no pitch on both sides (that would count as centre)
  const tune = [64, 67, 64, 60, 69, 72, 69, 64, 65, 69, 72, 69, 67, 71, 74, 67];
  const sv = tones(tune.map((m, i) => [m, 0.25 + i * 0.5, 0.65 + i * 0.5]), len, 0.2), sl = tones(sideL, len, 0.25), sr = tones(sideR, len, 0.25);
  const SL = sv.map((v, i) => v + sl[i]), SR2 = sv.map((v, i) => v + sr[i]), SL0 = SL.slice(), SR0 = SR2.slice();
  const st = await SC.splitCentre(SL, SR2);
  let sum = 0; for (let i = 0; i < SL.length; i++) sum = Math.max(sum, Math.abs(st.vocal[i] + st.instrumental[i] - (SL[i] + SR2[i]) / 2));
  ok(sum < 1e-6, `The isolated vocal and the instrumental add up to the mix exactly (largest difference ${sum.toExponential(1)})`);
  ok(SL.every((v, i) => v === SL0[i]) && SR2.every((v, i) => v === SR0[i]), 'Splitting never changes the original channels');
  // asking for one part makes only that one (half the memory on a long song), and it is the same audio
  const onlyV = await SC.splitCentre(SL, SR2, SR, { part: 'vocal' }), onlyI = await SC.splitCentre(SL, SR2, SR, { part: 'instrumental' });
  ok(Object.keys(onlyV).join() === 'vocal' && Object.keys(onlyI).join() === 'instrumental' && onlyV.vocal.every((v, i) => v === st.vocal[i]) && onlyI.instrumental.every((v, i) => v === st.instrumental[i]) && SL.every((v, i) => v === SL0[i]),
    'Asking for only the vocal or only the instrumental gives exactly that part, and nothing else is kept');
  const vn = names(await SC.analyze(st.vocal, SR, {}));
  ok(vn === tune.map(SC.midiName).join(' '), `The melody is found in the isolated vocal: ${vn}`);
  // browsers decode a file at their own rate (often 48 kHz): the same song must split as well there
  const up = (x) => SC.resample(x, SR, 48000), st48 = await SC.splitCentre(up(SL), up(SR2), 48000);
  const vn48 = names(await SC.analyze(st48.vocal, 48000, {}));
  ok(vn48 === tune.map(SC.midiName).join(' '), `At 48 kHz the isolated vocal gives the same melody (it gained low chord notes before the piece length followed the rate): ${vn48}`);
  const t48 = (await SC.chordTrack(st48.instrumental, 48000)).filter((s) => s.chord !== 'N').map((s) => s.chord).join(' ');
  ok(t48 === 'C Am F G', `At 48 kHz the chords are the same: ${t48}`);
  const track = await SC.chordTrack(st.instrumental, SR), heard = track.filter((s) => s.chord !== 'N');
  const TOL = 0.25, bounds = heard.slice(1).map((s) => s.start), want2 = [2.2, 4.2, 6.2];
  ok(heard.map((s) => s.chord).join(' ') === 'C Am F G', `Chords from the instrumental: ${track.map((s) => `${s.chord} ${s.start.toFixed(2)}-${s.end.toFixed(2)}`).join(', ')}`);
  ok(bounds.length === 3 && bounds.every((b, i) => Math.abs(b - want2[i]) <= TOL), `Each chord change is within ${TOL} s of where it was played (2.2, 4.2, 6.2 s): ${bounds.map((b) => b.toFixed(2)).join(', ')}`);
  ok(track[0].start === 0 && Math.abs(track[track.length - 1].end - len) < 1e-9 && track.every((s, i) => !i || s.start === track[i - 1].end), 'The chord track covers the whole song with no gaps or overlaps');
  // vocal reduction keeps the band's low end and top: a centred bass, kick and hi-hat stay in the instrumental
  const drums = (rate) => {
    const n = Math.round(len * rate), bass = new Float32Array(n), kit = new Float32Array(n);
    prog.forEach(([, [root]], i) => { const f = hz(root - 12), t0 = 0.2 + i * bar; for (let k = Math.round(t0 * rate); k < Math.round((t0 + bar) * rate); k++) { const t = k / rate - t0, env = Math.min(1, t / 0.01, (bar - t) / 0.02); bass[k] += 0.3 * env * (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t)); } });
    for (let b = 0.2; b < len - 0.3; b += 0.5) for (let k = Math.round(b * rate), e = k + Math.round(0.15 * rate); k < e && k < n; k++) { const t = k / rate - b; kit[k] += 0.5 * Math.exp(-t / 0.05) * Math.sin(2 * Math.PI * (55 - 40 * t) * t); }
    if (rate > 40000) for (let b = 0.45; b < len - 0.1; b += 0.25) for (let k = Math.round(b * rate), e = k + Math.round(0.05 * rate); k < e && k < n; k++) { const t = k / rate - b; for (const fh of [12000, 13700, 15100, 17300]) kit[k] += 0.05 * Math.exp(-t / 0.015) * Math.sin(2 * Math.PI * fh * t + fh); }
    return { bass, kit };
  };
  const kept = (inst, ref, mix) => { let num = 0, den = 0; for (let i = 0; i < ref.length; i++) { num += (inst[i] - mix[i]) * ref[i]; den += ref[i] * ref[i]; } return num / den; }; // share of ref found in inst beyond the band-less instrumental
  for (const rate of [SR, 48000]) {
    const up = (x) => rate === SR ? x : SC.resample(x, SR, rate), dl = up(SL), dr = up(SR2), { bass, kit } = drums(rate);
    const BL = dl.map((v, i) => v + bass[i] + kit[i]), BR = dr.map((v, i) => v + bass[i] + kit[i]);
    const plain = await SC.splitCentre(dl, dr, rate), full = await SC.splitCentre(BL, BR, rate), band = bass.map((v, i) => v + kit[i]);
    const share = kept(full.instrumental, band, plain.instrumental), old = await SC.centreFocus(BL, BR, { sr: rate });
    let oldShare = 0, den = 0; for (let i = 0; i < band.length; i++) { oldShare += ((BL[i] + BR[i]) / 2 - old[i] - plain.instrumental[i]) * band[i]; den += band[i] * band[i]; }
    const vn2 = names(await SC.analyze(full.vocal, rate, {})), ch2 = (await SC.chordTrack(full.instrumental, rate)).filter((x) => x.chord !== 'N').map((x) => x.chord).join(' ');
    ok(share > 0.85 && oldShare / den < 0.3, `At ${rate} Hz the instrumental keeps a centred bass, kick${rate > 40000 ? ' and hi-hat' : ''}: ${Math.round(share * 100)} % of them (taking all of the centre kept ${Math.round(100 * oldShare / den)} %)`);
    ok(vn2 === tune.map(SC.midiName).join(' ') && ch2 === 'C Am F G', `With them in the mix, the vocal still gives the melody (${vn2}) and the instrumental the chords (${ch2})`);
  }
  const quiet = await SC.chordTrack(new Float32Array(SR * 3), SR);
  ok(quiet.length === 1 && quiet[0].chord === 'N', 'Silence gives no chord (N), not a guess');

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
