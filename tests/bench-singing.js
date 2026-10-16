// Detection benchmark (not part of npm test): many random sung melodies in eight styles, the same
// ones for every detector, and how many come out exactly right. Use it before and after changing
// detect.js. Compare with an earlier version by giving its project folder:
//   node tests/bench-singing.js                      (this project only)
//   node tests/bench-singing.js /path/to/older/copy  (older copy first, then this project)
// Options: N=120 (melodies per style), SEED=777.
const path = require('path');
const dirs = process.argv.slice(2).concat(path.join(__dirname, '..'));
const dets = dirs.map((d) => require(path.resolve(d, 'song-catcher/detect.js')));
const SR = 44100;
let seed = +(process.env.SEED || 12345);
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const R = (a, b) => a + (b - a) * rnd();

function render(notes, o) {
  const starts = []; let T = 0;
  for (const nt of notes) { starts.push(T); T += nt.dur + (o.join === 'gap' ? o.gap : 0); }
  const n = Math.round((T + 0.3) * SR), x = new Float32Array(n), vibPh = R(0, 6.28);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let k = starts.length - 1; while (k > 0 && t < starts[k]) k--;
    const nt = notes[k], u = t - starts[k];
    if (u > nt.dur) { ph = 0; continue; } // a rest
    let m = nt.midi;
    if (o.scoop && u < o.sd) m -= o.scoop * (1 - u / o.sd);
    if (o.glide && k > 0 && o.join !== 'gap' && u < o.glide) m = notes[k - 1].midi + (nt.midi - notes[k - 1].midi) * (u / o.glide);
    m += o.vib * Math.sin(2 * Math.PI * o.vibRate * t + vibPh) + o.drift * (t / T);
    ph += 2 * Math.PI * 440 * Math.pow(2, (m - 69) / 12) / SR;
    let env = Math.min(1, u / 0.03, (nt.dur - u) / 0.03);
    if (o.join !== 'gap') { env = Math.min(1, t / 0.03, (T - t) / 0.03); if (o.join === 'dip') for (const s of starts.slice(1)) env *= 1 - 0.9 * Math.exp(-(((t - s) / 0.025) ** 2)); }
    x[i] = 0.25 * env * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph) + 0.15 * Math.sin(4 * ph));
  }
  if (o.noise) for (let i = 0; i < n; i++) x[i] += (rnd() * 2 - 1) * o.noise;
  return x;
}
function editDist(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const styles = {
  'plain, rests':          () => ({ join: 'gap', gap: R(0.06, 0.2), vib: 0, vibRate: 5.5, drift: 0, durs: [0.2, 0.6] }),
  'plain, re-attacked':    () => ({ join: 'dip', vib: 0, vibRate: 5.5, drift: 0, durs: [0.2, 0.6] }),
  'legato, glides':        () => ({ join: 'legato', glide: R(0.03, 0.12), vib: 0, vibRate: 5.5, drift: 0, durs: [0.2, 0.6] }),
  'mild vibrato 0-40':     () => ({ join: rnd() < 0.5 ? 'dip' : 'legato', glide: 0.05, vib: R(0, 0.4), vibRate: R(4.5, 6.5), drift: 0, durs: [0.25, 0.7] }),
  'wide vibrato 50-90':    () => ({ join: rnd() < 0.5 ? 'dip' : 'legato', glide: 0.05, vib: R(0.5, 0.9), vibRate: R(4.5, 6.5), drift: 0, durs: [0.3, 0.8] }),
  'scoops 0.5-2 st':       () => ({ join: 'dip', scoop: R(0.5, 2), sd: R(0.06, 0.15), vib: R(0, 0.3), vibRate: 5.5, drift: 0, durs: [0.3, 0.7] }),
  'quick notes 120-200ms': () => ({ join: rnd() < 0.5 ? 'dip' : 'legato', glide: 0.03, vib: 0, vibRate: 5.5, drift: 0, durs: [0.12, 0.2] }),
  'noise and drift':       () => ({ join: rnd() < 0.5 ? 'dip' : 'gap', gap: 0.1, vib: R(0, 0.3), vibRate: 5.5, drift: R(-1, 1), noise: R(0.01, 0.05), durs: [0.25, 0.6] }),
};
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
(async () => {
  const N = +process.env.N || 60;
  console.log('style'.padEnd(24) + dirs.map((d) => path.basename(path.resolve(d)).slice(0, 14).padEnd(16) + 'err/note  ').join(''));
  for (const [name, mk] of Object.entries(styles)) {
    const stats = dets.map(() => ({ exact: 0, err: 0, notes: 0 }));
    for (let r = 0; r < N; r++) {
      const o = mk(), len = 5 + Math.floor(rnd() * 5);
      let m = 55 + Math.floor(rnd() * 12); const notes = [];
      for (let i = 0; i < len; i++) {
        notes.push({ midi: m, dur: R(o.durs[0], o.durs[1]) });
        let step = 0; while (step === 0) step = Math.round(R(-5, 5));
        const next = Math.max(48, Math.min(76, m + step));
        m = next === m ? m - Math.sign(step) * 2 : next; // never the same note twice in a row
      }
      const x = render(notes, o), want = notes.map((nt) => nt.midi);
      for (let d = 0; d < dets.length; d++) {
        const got = (await dets[d].analyze(x, SR, {})).notes.map((nt) => nt.midi);
        // with drift, judge the melody, not where the whole thing ended up
        const off = o.drift && got.length ? Math.round(median(got.map((g, i) => g - (want[i] ?? want[want.length - 1])))) : 0;
        const e = editDist(want, got.map((g) => g - off));
        stats[d].err += e; stats[d].notes += want.length; if (e === 0) stats[d].exact++;
      }
    }
    console.log(name.padEnd(24) + stats.map((s) => `${(100 * s.exact / N).toFixed(0).padStart(4)}% exact   ${(s.err / s.notes).toFixed(3)}    `).join(''));
  }
})();
