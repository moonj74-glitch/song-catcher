// Measures memory and time for a large library (not part of npm test; it takes a few minutes).
// Builds a backup with N recordings of SECS seconds each (48 kHz, like a phone recording),
// restores it into an empty library, makes a backup of it, and checks that backup, sampling the
// page's JavaScript memory and the browser's total memory throughout.
//   node tests/probe-large.js            (N=20, SECS=60: about 115 MB of audio)
//   N=40 SECS=120 node tests/probe-large.js
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os'), { execSync } = require('child_process');
const SC = require('../song-catcher/detect.js');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-large');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher')); // SC_ROOT: another copy's app folder, to compare
const PORT = 8769, URL = `http://localhost:${PORT}/`;
const N = +process.env.N || 20, SECS = +process.env.SECS || 60, SR = 48000;
const MB = (b) => (b / 1048576).toFixed(0) + ' MB';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});

function buildBackup(file) {
  const fd = fs.openSync(file, 'w');
  fs.writeSync(fd, `{"format":"song-catcher","kind":"backup","version":2,"app":"probe","exportedAt":${Date.now()},"items":[`);
  let audioBytes = 0;
  for (let k = 0; k < N; k++) {
    const n = SECS * SR, x = new Float32Array(n);
    let seed = 1234 + k;
    for (let i = 0; i < n; i++) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; x[i] = 0.2 * Math.sin(2 * Math.PI * (220 + 20 * k) * i / SR) + 0.02 * (seed / 4294967296 - 0.5); }
    const wav = Buffer.from(SC.encodeWav(SC.floatToInt16(x), SR));
    audioBytes += wav.length;
    const crc = SC.crc32(new Uint8Array(wav));
    const idea = { id: 'idea_probe_' + k, title: 'Probe recording ' + (k + 1), createdAt: Date.now() - k * 60000, updatedAt: Date.now(), lastOpenedAt: Date.now(), source: 'recording', audioName: `probe ${k + 1}.wav`, audioMime: 'audio/wav', audioSize: wav.length, duration: SECS,
      notes: [{ id: 'n1', start: 0.5, end: 1.5, midi: 57, edited: false, span: [0.5, 1.5] }], line: null, tuningCents: 0, sensitivity: 0.5, analyzedAt: Date.now(), analysisError: '', octaveMode: 'auto', spacing: 'even', view: { zoom: 140, scroll: 0, cursor: 0 }, cleared: [], audioCrc: crc, keySchema: 3, exportRequestedAt: 0, exportRequestedKey: '', verifiedAt: 0, verifiedKey: '' };
    fs.writeSync(fd, (k ? ',' : '') + JSON.stringify({ idea, audio: { name: idea.audioName, mime: 'audio/wav', size: wav.length, crc, data: wav.toString('base64') } }));
  }
  const song = { id: 'song_probe', title: 'Probe song', recordingIds: ['idea_probe_0'], draft: '[G]Probe line', versions: [], arrangements: [{ id: 'arr_probe', name: 'Main' }] };
  fs.writeSync(fd, `],"songs":[${JSON.stringify(song)}],"setlists":[],"files":[],"settings":[]}`);
  fs.closeSync(fd);
  return audioBytes;
}

// Samples the page's JavaScript heap (via the DevTools protocol) and the browser's total memory.
function sampler(cdp, label) {
  let heap = 0, rss = 0, page = 0, on = true;
  // resident memory of every browser process, and of the page's own (renderer) process
  const mem = () => { try { const lines = execSync('ps -eo rss=,args=').toString().split('\n').filter((l) => /chrom|headless_shell/.test(l) && !/ps -eo/.test(l)); const kb = (f) => lines.filter(f).reduce((a, l) => a + (+l.trim().split(/\s+/)[0] || 0), 0) * 1024; return { all: kb(() => true), page: kb((l) => /--type=renderer/.test(l)) }; } catch (e) { return { all: 0, page: 0 }; } };
  const tick = async () => {
    while (on) {
      try { const m = await cdp.send('Performance.getMetrics'); const h = m.metrics.find((x) => x.name === 'JSHeapUsedSize'); if (h && h.value > heap) heap = h.value; } catch (e) {}
      const r = mem(); if (r.all > rss) rss = r.all; if (r.page > page) page = r.page;
      await new Promise((res) => setTimeout(res, 50));
    }
  };
  const t0 = Date.now(), p = tick();
  return async () => { on = false; await p; return { label, heap, rss, page, secs: (Date.now() - t0) / 1000 }; };
}

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const file = path.join(OUT, `probe-backup-${N}x${SECS}s.json`);
  const audio = buildBackup(file);
  const size = fs.statSync(file).size;
  console.log(`Library: ${N} recordings of ${SECS} s (${MB(audio)} of audio); backup file ${MB(size)}`);
  const browser = await chromium.launch({ args: ['--js-flags=--expose-gc'] });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1200, height: 900 } });
  const errors = [];
  let page, cdp;
  // each step in a fresh page (its own process), so memory left over from one step does not count in the next
  const fresh = async () => {
    if (page) await page.close();
    page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message)); page.on('dialog', (d) => d.accept());
    await page.goto(URL);
    await page.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db);
    cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    await page.waitForTimeout(500);
  };
  await fresh();
  const results = [];
  const notice = () => page.evaluate(() => document.querySelector('#notice').textContent);
  const gc = () => page.evaluate(() => window.gc && window.gc());

  await gc();
  let stop = sampler(cdp, 'restore');
  await page.setInputFiles('#fileRestore', file);
  await page.waitForFunction(() => /Restore finished|Not restored|could not/.test(document.querySelector('#notice').textContent), null, { timeout: 600000 });
  results.push(await stop());
  console.log('restore:', (await notice()).slice(0, 140));

  await fresh();
  stop = sampler(cdp, 'backup');
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 600000 }), page.click('#btnBackup')]);
  const out = path.join(OUT, 'probe-made-backup.json');
  await d.saveAs(out);
  results.push(await stop());
  const outSize = fs.statSync(out).size;
  console.log('backup made:', MB(outSize));

  await fresh();
  stop = sampler(cdp, 'check');
  await page.setInputFiles('#fileCheck', out);
  await page.waitForFunction(() => /Checked/.test(document.querySelector('#notice').textContent), null, { timeout: 600000 });
  results.push(await stop());
  console.log('check:', (await notice()).slice(0, 140));

  for (const r of results) console.log(`${r.label.padEnd(8)} ${r.secs.toFixed(1).padStart(6)} s   peak JavaScript memory ${MB(r.heap).padStart(7)}   peak page process ${MB(r.page).padStart(7)} (${(r.page / size).toFixed(1)}x the file)   peak whole browser ${MB(r.rss)}`);
  console.log(errors.length ? 'Script errors: ' + errors.join(' | ') : 'No script errors');
  await browser.close(); server.close();
})().catch((e) => { console.error(e); process.exit(2); });
