// Song Catcher — consecutive-take regression suite (SONGv30, Phase A): many recordings in one
// browser session without reloading, each verified to have captured real, non-silent audio that was
// stored and read back; the AudioWorklet module registered only once per audio engine; a prompt,
// visible warning when no sound arrives (instead of a misleading timer); a microphone track ending
// mid-take; and a silent take that is kept and honestly reported instead of being lost or praised.
// Runs its own small server on port 8784. Chromium with a fake microphone is not iPhone Safari; that
// acceptance step stays open and is named at the end.
const { chromium, devices } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const SC = require('../song-catcher/detect.js');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-consec');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8784, URL = `http://localhost:${PORT}/`;
const MARY = path.join(__dirname, 'mary.wav');
const SILENT = path.join(OUT, 'silence.wav');
fs.writeFileSync(SILENT, Buffer.from(SC.encodeWav(new Int16Array(22050 * 6), 22050))); // 6 s of digital silence
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };
const section = (t) => console.log('\n== ' + t);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(r);
});

const INIT = () => {
  window.__streams = [];
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => { const s = await gum(c); window.__streams.push(s); return s; };
  window.__addModuleCalls = 0;
  const am = AudioWorklet.prototype.addModule;
  AudioWorklet.prototype.addModule = function (...a) { window.__addModuleCalls++; return am.apply(this, a); };
  // when set, the next read of the 'audio' store returns a damaged copy, simulating a recording
  // that does not match its check value when read back after saving
  window.__corruptAudioRead = false;
  const get = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function (k) {
    const r = get.call(this, k);
    if (this.name !== 'audio' || !window.__corruptAudioRead) return r;
    window.__corruptAudioRead = false;
    return r.then((v) => {
      if (!v || !v.buf) return v;
      const c = v.buf.slice(0);
      new Uint8Array(c)[100] ^= 0xff;
      return Object.assign({}, v, { buf: c });
    });
  };
};
async function openApp(browser, opts) {
  const context = await browser.newContext(Object.assign({ permissions: ['microphone'], acceptDownloads: true, viewport: { width: 1200, height: 900 } }, opts || {}));
  await context.addInitScript(INIT);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(URL);
  await page.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  return { context, page };
}
const noticeText = async (p) => (await p.textContent('#notice')).replace(/OK$/, '').trim();
const ready = (p, ms) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: ms || 20000 });
const home = (p) => p.waitForFunction(() => SCCore.view === 'home' && SCCore.db, null, { timeout: 10000 });
const idb = (p, fn, arg) => p.evaluate(`(async () => {
  const d = await new Promise((r, j) => { const q = indexedDB.open('song-catcher'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
  const R = (q) => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const all = (s) => R(d.transaction(s).objectStore(s).getAll());
  const get = (s, k) => R(d.transaction(s).objectStore(s).get(k));
  try { return await (${fn.toString()})(d, ${JSON.stringify(arg === undefined ? null : arg)}, all, get, R); } finally { d.close(); }
})()`);
// Reads an idea's stored recording from the device's own database and reports what is really there.
const storedCheck = (p, id) => idb(p, async (d, ideaId, all, get) => {
  const idea = await get('ideas', ideaId);
  const au = await get('audio', ideaId);
  if (!idea || !au || !au.buf) return { ok: false, why: 'missing' };
  const u8 = new Uint8Array(au.buf);
  const crc = SC.crc32(u8);
  const pcm = new Int16Array(au.buf, 44); // skip the WAV header
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) { const a = Math.abs(pcm[i]); if (a > peak) peak = a; }
  return { ok: crc === (idea.audioCrc >>> 0) && au.buf.byteLength === idea.audioSize, crc: crc === (idea.audioCrc >>> 0), size: au.buf.byteLength === idea.audioSize, peak, dur: idea.duration, notes: idea.notes.length, analyzed: idea.analyzedAt > 0 };
}, id);

// One take: record for `ms`, checking mid-take that samples really arrive and the take uses the
// worklet path, then stop and wait for the saved idea. Returns the new idea's id.
async function take(p, ms, label) {
  await p.click('#btnRecord');
  await p.waitForFunction(() => SongCatcher.rec.active, null, { timeout: 10000 });
  await p.evaluate(() => { if (!window.__actx) window.__actx = SongCatcher.audio; });
  await p.waitForTimeout(ms);
  const mid = await p.evaluate(() => ({
    node: SongCatcher.rec.node && SongCatcher.rec.node.constructor.name,
    samplesIn: SongCatcher.rec.samplesIn, sr: SongCatcher.rec.sr, active: SongCatcher.rec.active,
    warnHidden: document.querySelector('#recWarn').hidden, warn: document.querySelector('#recWarn').textContent,
    capturedText: document.querySelector('#recCaptured').textContent,
    ctxState: SongCatcher.audio.state, ctxSame: SongCatcher.audio === window.__actx,
  }));
  const cm = /(\d+):(\d\d) of sound captured/.exec(mid.capturedText);
  const capturedSecs = cm ? (+cm[1]) * 60 + (+cm[2]) : NaN;
  ok(mid.active && mid.node === 'AudioWorkletNode', `${label}: capture node is an AudioWorkletNode (not the ScriptProcessor fallback; got ${mid.node})`);
  ok(mid.samplesIn > mid.sr * 0.8, `${label}: real audio samples are arriving (${(mid.samplesIn / mid.sr).toFixed(2)} s of sound in ${ms} ms of recording)`);
  ok(mid.ctxState === 'running', `${label}: the audio engine is running (${mid.ctxState})`);
  ok(mid.warnHidden, `${label}: no false capture warning while sound flows`);
  ok(!isNaN(capturedSecs) && capturedSecs >= mid.samplesIn / mid.sr - 0.4, `${label}: the screen shows the seconds of sound actually captured ("${mid.capturedText}")`);
  await p.click('#btnStop');
  await ready(p);
  const id = await p.evaluate(() => SongCatcher.cur.idea.id);
  await p.click('#goHome');
  await home(p);
  return id;
}

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'],
  });
  const phone = Object.assign({}, devices['iPhone 13'], { permissions: ['microphone'], acceptDownloads: true });

  /* ---------------- 1. five consecutive takes on an iPhone-sized screen, no reload ---------------- */
  section('1. Five consecutive takes in one session (iPhone-sized screen), each verified stored and non-silent');
  let { context, page: p } = await openApp(browser, phone);
  await p.evaluate(() => (window.__actx = null));
  const ids = [];
  for (let i = 1; i <= 5; i++) ids.push(await take(p, 2200, `take ${i}`));
  const adds = await p.evaluate(() => window.__addModuleCalls);
  ok(adds === 1, `The recorder's worklet module was registered exactly once for ${ids.length} takes on the reused engine (addModule calls: ${adds})`);
  ok(await p.evaluate(() => SongCatcher.audio === window.__actx), 'The same audio engine object carried every take (no rebuild while it was running)');
  for (let i = 0; i < ids.length; i++) {
    const c = await storedCheck(p, ids[i]);
    ok(c.ok && c.crc && c.size, `take ${i + 1}: the stored recording matches its check value byte for byte (size ${c.size ? 'ok' : 'BAD'})`);
    ok(c.peak > 100, `take ${i + 1}: the recording holds real sound, not silence (peak ${c.peak}/32767)`);
    ok(c.dur > 1.5 && c.dur < 4 && c.notes > 0 && c.analyzed, `take ${i + 1}: ${c.dur.toFixed(2)} s saved and analyzed, ${c.notes} notes found`);
  }
  const nIdeas = await idb(p, async (d, a, all) => (await all('ideas')).length);
  ok(nIdeas === 5, `All five takes are separate saved ideas in one session (${nIdeas} ideas in the library)`);
  ok(await p.evaluate(() => window.__streams.length === 5 && window.__streams.every((s) => s.getTracks().every((t) => t.readyState === 'ended'))), 'Every take released its microphone track');
  ok(p.errors.length === 0, 'No script errors across five takes' + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));

  /* ---------------- 2. the microphone track ends mid-take, and the very next take still works ---------------- */
  section('2. Microphone track ends mid-take: honest message, partial take kept, next take works');
  await p.click('#btnRecord');
  await p.waitForFunction(() => SongCatcher.rec.active, null, { timeout: 10000 });
  await p.waitForTimeout(1500);
  await p.evaluate(() => window.__streams[window.__streams.length - 1].getAudioTracks().forEach((t) => t.stop()));
  await ready(p);
  const micId = await p.evaluate(() => SongCatcher.cur.idea.id);
  let msg = await noticeText(p);
  ok(/microphone was disconnected or turned off/.test(msg) && /saved on this device/.test(msg), 'Message names the real cause and what was saved: "' + msg.slice(0, 140) + '…"');
  const mc = await storedCheck(p, micId);
  ok(mc.ok && mc.peak > 100 && mc.dur > 0.8, `The part captured before the microphone died is saved intact (${mc.dur.toFixed(2)} s, peak ${mc.peak})`);
  await p.click('#goHome'); await home(p);
  const id6 = await take(p, 2200, 'take after the microphone died');
  const c6 = await storedCheck(p, id6);
  ok(c6.ok && c6.peak > 100 && c6.dur > 1.5, `The very next take in the same session records and saves real audio (${c6.dur.toFixed(2)} s, peak ${c6.peak})`);

  /* ---------------- 3. no sound arriving: prompt visible warning, then an honest stop ---------------- */
  section('3. Capture pipeline goes quiet: the warning shows at once instead of a misleading timer');
  await p.click('#btnRecord');
  await p.waitForFunction(() => SongCatcher.rec.active, null, { timeout: 10000 });
  await p.waitForTimeout(1200);
  ok(await p.isHidden('#recWarn'), 'While sound flows, no warning is shown');
  await p.evaluate(() => { SongCatcher.rec.node.port.onmessage = null; }); // the pipeline stops delivering
  await p.waitForFunction(() => !document.querySelector('#recWarn').hidden, null, { timeout: 4000 });
  const warn = await p.textContent('#recWarn');
  ok(/No sound is arriving/.test(warn), 'Within about a second the screen warns: "' + warn.slice(0, 90) + '…"');
  ok(await p.evaluate(() => document.querySelector('.rec-box').classList.contains('warn')), 'The recording light changes to the warning state');
  await p.waitForFunction(() => !SongCatcher.rec.active, null, { timeout: 6000 }); // auto-stop after 2.5 s without data
  await ready(p);
  const ndId = await p.evaluate(() => SongCatcher.cur.idea.id);
  msg = await noticeText(p);
  ok(/stopped sending sound/.test(msg), 'The stop message says why: "' + msg.slice(0, 120) + '…"');
  const nc = await storedCheck(p, ndId);
  ok(nc.ok && nc.peak > 100 && nc.dur > 0.8, `What was captured before the cut is saved and verified (${nc.dur.toFixed(2)} s, peak ${nc.peak})`);
  await p.click('#goHome'); await home(p);
  const id8 = await take(p, 2200, 'take after the quiet pipeline');
  const c8 = await storedCheck(p, id8);
  ok(c8.ok && c8.peak > 100, `Recording works again right after the failed take (peak ${c8.peak})`);
  ok(await p.evaluate(() => window.__addModuleCalls) === 1, 'Still only one worklet registration after 8 takes');
  ok(p.errors.length === 0, 'No script errors in the failure-path tests' + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));
  await context.close();

  /* ---------------- 4. a silent take is not lost and not praised: kept, and said to be silence ---------------- */
  section('4. Digital silence (a rest or a dead mic) does not end the take, and the saved take is reported honestly');
  const browser2 = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + SILENT, '--autoplay-policy=no-user-gesture-required'],
  });
  ({ context, page: p } = await openApp(browser2, phone));
  await p.click('#btnRecord');
  await p.waitForFunction(() => SongCatcher.rec.active, null, { timeout: 10000 });
  await p.waitForTimeout(4500); // longer than the old 3-second silence cut-off
  const midS = await p.evaluate(() => ({ active: SongCatcher.rec.active, warn: document.querySelector('#recWarn').textContent, warnShown: !document.querySelector('#recWarn').hidden, samplesIn: SongCatcher.rec.samplesIn / SongCatcher.rec.sr }));
  ok(midS.active, 'After 4.5 s of pure silence the take is still running (a rest is not treated as a dead microphone)');
  ok(midS.samplesIn > 4, `Samples are still arriving (${midS.samplesIn.toFixed(1)} s)`);
  ok(midS.warnShown && /Only silence/.test(midS.warn), 'A warning does say that only silence is arriving: "' + midS.warn.slice(0, 80) + '…"');
  await p.click('#btnStop');
  await ready(p);
  const silId = await p.evaluate(() => SongCatcher.cur.idea.id);
  msg = await noticeText(p);
  ok(/only silence/.test(msg) && /saved on this device/.test(msg) && !/All .* that was captured is saved on this device\.$/.test(msg), 'The saved take is reported as silence, not as a good recording: "' + msg.slice(0, 160) + '…"');
  const sc = await storedCheck(p, silId);
  ok(sc.ok && sc.peak === 0 && sc.dur > 4, `The silent take is preserved exactly as captured (${sc.dur.toFixed(2)} s, peak ${sc.peak}) and passes its check value`);
  ok(p.errors.length === 0, 'No script errors in the silence test' + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));
  await context.close();
  await browser2.close();

  /* ---------------- 5. a failed readback after saving keeps the audio recoverable across a reload ---------------- */
  section('5. Failed readback: rescue panel in the page, and the stored pieces survive a reload');
  ({ context, page: p } = await openApp(browser));
  await p.click('#btnRecord');
  await p.waitForFunction(() => SongCatcher.rec.active, null, { timeout: 10000 });
  await p.waitForTimeout(2200);
  await p.evaluate(() => (window.__corruptAudioRead = true)); // the next audio read comes back damaged
  await p.click('#btnStop');
  await p.waitForFunction(() => !document.querySelector('#rescue').hidden, null, { timeout: 15000 });
  await p.waitForFunction(() => /could not save the finished recording/.test(document.querySelector('#notice').textContent), null, { timeout: 15000 }).catch(() => {}); // (the message follows the panel)
  msg = await noticeText(p);
  ok(/could not save the finished recording/.test(msg) && /did not match when read back/.test(msg), 'The message says the readback did not match: "' + msg.slice(0, 150) + '…"');
  ok(/kept as an unfinished recording you can recover/.test(msg), 'It says the stored part stays recoverable: "' + ((msg.match(/Only [^.]*\./) || ['(sentence missing)'])[0]) + '"');
  const kept = await idb(p, async (d, a, all, get) => {
    const sessions = await all('sessions');
    const ideas = await all('ideas');
    const chunks = await all('chunks');
    return { sessions: sessions.length, ideas: ideas.length, chunks: chunks.length };
  });
  ok(kept.ideas === 0 && kept.sessions === 1 && kept.chunks > 0, `The damaged idea/audio were not kept, but the session and ${kept.chunks} stored pieces remain on the device`);
  ok(await p.isVisible('#rescue [data-act="download"]'), 'The full recording is held in the page\'s red rescue panel meanwhile');
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.waitForSelector('#recovery:not([hidden])', { timeout: 10000 });
  const recText = await p.textContent('#recovery');
  ok(/unfinished recording/.test(recText) && /stored on this device/.test(recText), 'After the reload the unfinished recording is offered for recovery: "' + recText.split('.')[0] + '."');
  await p.click('#recovery button.primary');
  await ready(p);
  const rbId = await p.evaluate(() => SongCatcher.cur.idea.id);
  const rc = await storedCheck(p, rbId);
  ok(rc.ok && rc.peak > 100 && rc.dur > 1.5, `Recovering after the reload yields the stored audio intact and verified (${rc.dur.toFixed(2)} s, peak ${rc.peak}, crc ok)`);
  const after = await idb(p, async (d, a, all) => ({ sessions: (await all('sessions')).length, chunks: (await all('chunks')).length }));
  ok(after.sessions === 0 && after.chunks === 0, 'After a successful recovery the pieces are cleaned up');
  ok(p.errors.length === 0, 'No script errors in the readback-failure test' + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));
  await context.close();

  /* ---------------- 6. (Claude, SONG REVIEWv3) the Recover it button checks too, and never makes a second copy ---------------- */
  section('6. Recover it: a failed readback keeps the pieces; recovering twice adds nothing');
  ({ context, page: p } = await openApp(browser));
  await p.click('#btnRecord');
  await p.waitForFunction(() => SongCatcher.rec.active, null, { timeout: 10000 });
  await p.waitForTimeout(2200);
  await p.evaluate(() => (window.__corruptAudioRead = true));
  await p.click('#btnStop');
  await p.waitForFunction(() => !document.querySelector('#rescue').hidden, null, { timeout: 15000 });
  await p.reload(); await home(p);
  await p.waitForSelector('#recovery:not([hidden])', { timeout: 10000 });
  const sess6 = (await idb(p, async (d, a, all) => (await all('sessions'))[0].id));
  await p.evaluate(() => (window.__corruptAudioRead = true)); // the readback after "Recover it" comes back damaged
  await p.click('#recovery button.primary');
  await p.waitForFunction(() => /could not finish recovering/.test(document.querySelector('#notice').textContent), null, { timeout: 15000 }).catch(() => {});
  msg = await noticeText(p);
  const k6 = await idb(p, async (d, a, all) => ({ ideas: (await all('ideas')).length, sessions: (await all('sessions')).length, chunks: (await all('chunks')).length }));
  ok(/could not finish recovering/.test(msg) && /did not match when read back/.test(msg) && /nothing was lost/.test(msg) && k6.ideas === 0 && k6.sessions === 1 && k6.chunks > 0,
    `Recover it with a damaged readback reports failure, keeps no bad copy, and leaves the session and its ${k6.chunks} pieces: "${msg.slice(0, 120)}…"`);
  await p.reload(); await home(p);
  await p.waitForSelector('#recovery:not([hidden])', { timeout: 10000 });
  // keep a copy of the stored pieces, to put back later as if their removal had failed
  await p.evaluate(async () => {
    const d = await new Promise((r) => { const q = indexedDB.open('song-catcher'); q.onsuccess = () => r(q.result); });
    const R = (q) => new Promise((res) => { q.onsuccess = () => res(q.result); });
    const t = d.transaction(['sessions', 'chunks']);
    window.__snap = { sessions: await R(t.objectStore('sessions').getAll()), keys: await R(t.objectStore('chunks').getAllKeys()), vals: await R(t.objectStore('chunks').getAll()) };
    d.close();
  });
  await p.click('#recovery button.primary');
  await ready(p);
  const rid6 = await p.evaluate(() => SongCatcher.cur.idea.id), rc6 = await storedCheck(p, rid6);
  const a6 = await idb(p, async (d, a, all) => ({ ideas: (await all('ideas')).length, sessions: (await all('sessions')).length, chunks: (await all('chunks')).length }));
  ok(rc6.ok && rc6.dur > 1.5 && rid6 === 'idea_' + sess6 && a6.ideas === 1 && a6.sessions === 0 && a6.chunks === 0,
    `After a reload, Recover it makes the recording, verified (${rc6.dur.toFixed(2)} s), and only then removes the pieces`);
  await p.evaluate(async () => { // the pieces back, as if removing them had failed after the recording was saved
    const d = await new Promise((r) => { const q = indexedDB.open('song-catcher'); q.onsuccess = () => r(q.result); });
    const t = d.transaction(['sessions', 'chunks'], 'readwrite');
    for (const x of window.__snap.sessions) t.objectStore('sessions').put(x);
    window.__snap.keys.forEach((k, i) => t.objectStore('chunks').put(window.__snap.vals[i], k));
    await new Promise((r) => { t.oncomplete = r; }); d.close();
  });
  await p.click('#nav [data-tab="capture"]').catch(() => {});
  await p.reload(); await home(p);
  await p.waitForSelector('#recovery:not([hidden])', { timeout: 10000 });
  await p.click('#recovery button.primary');
  await p.waitForFunction((id) => SongCatcher.cur && SongCatcher.cur.idea.id === id, rid6, { timeout: 20000 }).catch(() => {});
  const d6 = await idb(p, async (d, a, all) => ({ ideas: (await all('ideas')).map((i) => i.id), sessions: (await all('sessions')).length, chunks: (await all('chunks')).length }));
  ok(d6.ideas.length === 1 && d6.ideas[0] === rid6 && d6.sessions === 0 && d6.chunks === 0, 'Recovering the same session again finds the recording already made: no second copy, and the leftover pieces are removed');
  ok(p.errors.length === 0, 'No script errors in the Recover it test' + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));
  await context.close();
  await browser.close();
  server.close();
  console.log('\nNOTE: these run in Chromium with a fake microphone. Real iPhone Safari capture of consecutive takes remains the open acceptance step.');
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
