// Song Catcher v0.7.0: the practice player for a song's recordings in Write: position bar, 5-second
// steps, slower speeds that keep the pitch, an A-B loop, logging the practice, and one player at a
// time. Phone-sized screen. Runs its own server on port 8780. (Chromium with a fake microphone, not
// Safari: a browser's own audio playback, not a real speaker.)
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-practice');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8780, URL = `http://localhost:${PORT}/`;
const MARY = path.join(__dirname, 'mary.wav');
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(r);
});

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => {
    window.__media = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { if (!window.__media.includes(this)) window.__media.push(this); return play.call(this); };
  });
  const p = await context.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(URL);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#btnRecord');
  const heard = new Set();
  for (let i = 0; i < 30; i++) { await p.waitForTimeout(200); heard.add(await p.textContent('#recNote')); }
  const trace = await p.evaluate(() => ({ n: SongCatcher.rec.trace.length, sung: SongCatcher.rec.trace.filter((x) => x.midi != null).length }));
  ok(['E4', 'D4', 'C4'].every((n) => heard.has(n)) && trace.sung > 20, `While recording, the screen names the note being sung and draws its line (heard ${[...heard].filter((x) => x !== '–').join(' ')}; ${trace.sung} readings in the last 6 seconds)`);
  await p.click('#btnStop');
  await p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 20000 });
  await p.click('#ideaSong button:has-text("Make it a song")');
  await p.waitForFunction(() => SCCore.view === 'write');
  await p.fill('#wTitle', 'Practice Song (test)');
  const media = () => p.evaluate(() => { const m = window.__media[window.__media.length - 1]; return m ? { t: m.currentTime, paused: m.paused, rate: m.playbackRate, pitch: m.preservesPitch !== false, d: m.duration } : null; });

  // 1. Play opens the practice player
  ok(await p.$eval('#wPractice', (b) => b.hidden), 'No player until a recording is played');
  await p.click('#wRecordings button:has-text("Play")');
  await p.waitForFunction(() => window.__media.some((m) => !m.paused), null, { timeout: 5000 });
  ok(!(await p.$eval('#wPractice', (b) => b.hidden)) && /Practice: /.test(await p.textContent('#wPractice')) && /❚❚ Pause/.test(await p.textContent('#wPractice .pp-play')), 'Play opens the practice player and plays');
  await p.waitForTimeout(600);
  const m1 = await media();
  ok(m1.t > 0.2 && /^0:0\d \/ 0:0\d$/.test((await p.textContent('#wPractice .pp-time')).trim()), `The position and length are shown and move (${(await p.textContent('#wPractice .pp-time')).trim()})`);
  // 2. slower without changing the pitch
  await p.selectOption('#wPractice select[aria-label="Speed"]', '0.75');
  const m2 = await media();
  ok(m2.rate === 0.75 && m2.pitch, 'Speed 75%: plays slower and keeps the pitch');
  // 3. an A-B loop
  await p.evaluate(() => { const m = window.__media[window.__media.length - 1]; m.currentTime = 0.5; });
  await p.click('#wPractice button:has-text("Set A")');
  await p.evaluate(() => { const m = window.__media[window.__media.length - 1]; m.currentTime = 1.6; });
  await p.click('#wPractice button:has-text("Set B")');
  const loop = await p.$eval('#wPractice', (b) => b.dataset.loop);
  const [a, bb] = loop.split('-').map(Number);
  ok(Math.abs(a - 0.5) < 0.15 && Math.abs(bb - 1.6) < 0.15 && /Looping 0:00–0:01/.test(await p.textContent('#wPractice .pp-loopinfo')) && !(await p.$eval('#wPractice .pp-band', (x) => x.hidden)),
    `Set A and Set B mark a loop (${loop}), shown on the bar`);
  const samples = [];
  for (let i = 0; i < 16; i++) { await p.waitForTimeout(200); samples.push((await media()).t); }
  ok(samples.every((t) => t >= a - 0.05 && t <= bb + 0.1) && samples.some((t, i) => i && t < samples[i - 1]), `It goes round and round between A and B (${samples.map((t) => t.toFixed(1)).join(' ')})`);
  // 4. steps, pause, clear
  await p.click('#wPractice button:has-text("Clear loop")');
  ok(/No loop/.test(await p.textContent('#wPractice .pp-loopinfo')), 'Clear loop ends the loop');
  await p.click('#wPractice .pp-play');
  await p.waitForTimeout(150);
  const paused = await media();
  await p.click('#wPractice button[aria-label="Forward 5 seconds"]');
  const fwd = await media();
  await p.click('#wPractice button[aria-label="Back 5 seconds"]');
  const back = await media();
  ok(paused.paused && /▶ Play/.test(await p.textContent('#wPractice .pp-play')) && fwd.t > paused.t && back.t < fwd.t && back.t >= 0, `Pause, then +5 s and −5 s move the position (${paused.t.toFixed(1)} → ${fwd.t.toFixed(1)} → ${back.t.toFixed(1)})`);
  // 5. logging the practice
  await p.click('#wPractice button:has-text("Log this practice")');
  await p.waitForTimeout(500);
  const hist = await p.evaluate(async () => (await SCCore.store.all('songs'))[0].history.map((h) => h.kind + ': ' + h.text).join(' | '));
  ok(/practice: Practised with “.+” at 75% speed/.test(hist), 'Log this practice puts it in the song’s history, with the speed');
  // 6. one player at a time: a scratch take stops it; closing it stops it
  await p.click('#wPractice .pp-play');
  await p.waitForFunction(() => window.__media.some((m) => !m.paused), null, { timeout: 3000 });
  await p.click('#wPractice button:has-text("Close")');
  ok(await p.evaluate(() => window.__media.every((m) => m.paused)) && await p.$eval('#wPractice', (b) => b.hidden), 'Close stops it and puts the player away');
  await p.click('#wRecordings button:has-text("Play")');
  await p.waitForFunction(() => window.__media.some((m) => !m.paused), null, { timeout: 3000 });
  const keptSpeed = await media();
  ok(keptSpeed.rate === 1, 'Played again after closing: normal speed');
  await p.click('#wPractice button:has-text("Close")');
  await p.dblclick('#wRecordings button:has-text("Play")'); // a quick double tap
  await p.waitForTimeout(800);
  ok(await p.evaluate(() => window.__media.filter((m) => !m.paused).length) === 1, 'A quick double tap on Play starts one player, not two');
  await p.click('#nav [data-tab="songs"]');
  await p.waitForFunction(() => SCCore.view === 'songs');
  ok(await p.evaluate(() => window.__media.every((m) => m.paused)), 'Leaving Write stops it');
  const wide = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  ok(wide, 'Nothing scrolls sideways on a phone');
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
