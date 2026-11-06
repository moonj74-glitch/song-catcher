// Song Catcher v0.7.0: the refreshed look, where it does something: a picture of each idea's melody
// and a search box once the list is long, song tiles coloured by readiness, the tuner's arc gauge,
// and the metronome's beat lights with eighths and triplets. Phone-sized screen. Runs its own
// server on port 8781. (Chromium, not Safari.)
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-look');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8781, URL = `http://localhost:${PORT}/`;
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
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await context.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(URL);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });

  // 0. a first visit: the welcome guide, until "Got it"; it can be shown again from Tips
  const w0 = await p.evaluate(() => ({ shown: !document.querySelector('#welcome').hidden, steps: [...document.querySelectorAll('#welcome .steps b')].map((b) => b.textContent).join(' / '), ideas: document.querySelector('#ideasCard').hidden }));
  ok(w0.shown && w0.steps === 'Catch a melody / Make it a song / Take it on stage / Keep it safe' && w0.ideas, `A first visit shows the welcome guide (${w0.steps}), in place of an empty idea list`);
  await p.click('#welcomeDone');
  await p.waitForTimeout(200);
  ok(await p.$eval('#welcome', (x) => x.hidden) && !(await p.$eval('#ideasCard', (x) => x.hidden)) && await p.$eval('#emptyList', (x) => !x.hidden && !!x.querySelector('.empty-art svg')), '"Got it" puts it away; the empty list shows its picture and how to begin');
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  ok(await p.$eval('#welcome', (x) => x.hidden), 'It stays away after reopening');
  await p.click('.tips summary');
  await p.click('#welcomeAgain');
  await p.waitForTimeout(200);
  ok(!(await p.$eval('#welcome', (x) => x.hidden)), '"Show the welcome guide again" under Tips brings it back');
  await p.click('#welcomeDone');
  await p.click('#nav [data-tab="songs"]'); await p.waitForFunction(() => SCCore.view === 'songs');
  await p.waitForFunction(() => !document.querySelector('#songEmpty').hidden, null, { timeout: 5000 }).catch(() => {}); // drawn just after the screen opens
  ok(await p.$eval('#songEmpty', (x) => !x.hidden && !!x.querySelector('.empty-art svg')), 'An empty song list shows a picture and how to begin');
  await p.click('#nav [data-tab="perform"]'); await p.waitForFunction(() => SCCore.view === 'perform');
  await p.waitForFunction(() => !document.querySelector('#setEmpty').hidden, null, { timeout: 5000 }).catch(() => {}); // the list is drawn just after the screen opens
  ok(await p.$eval('#setEmpty', (x) => !x.hidden && !!x.querySelector('.empty-art svg') && /Prepare for the show/.test(x.textContent)), 'No setlists yet: a picture and what a setlist is for');
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');

  // 1. ideas: a picture of each melody; a search box once there are more than six
  await p.evaluate(async () => {
    const names = ['Morning tune', 'River hum', 'Kitchen whistle', 'Train idea', 'Night verse', 'Porch riff', 'Rainy chorus', 'Bridge maybe'];
    for (let k = 0; k < names.length; k++) {
      const id = 'idea_look_' + k, wav = new Uint8Array(64);
      await SCCore.store.put('audio', { buf: wav.buffer, mime: 'audio/wav', name: 'x.wav' }, id);
      await SCCore.store.put('ideas', { id, title: names[k] + ' (test)', createdAt: Date.now() - k * 1000, updatedAt: Date.now(), lastOpenedAt: Date.now() - k * 1000, source: 'recording', duration: 3, audioSize: 64,
        notes: k === 7 ? [] : [0, 1, 2, 3].map((j) => ({ id: 'n' + j, start: j * 0.7, end: j * 0.7 + 0.5, midi: 60 + ((j * (k + 2)) % 7), edited: false, span: [j * 0.7, j * 0.7 + 0.5] })),
        line: null, tuningCents: 0, sensitivity: 0.5, analyzedAt: 1, analysisError: '', octaveMode: 'auto', spacing: 'even', view: { zoom: 140, scroll: 0, cursor: 0 }, cleared: [], audioCrc: SC.crc32(wav), keySchema: 3, exportRequestedAt: 0, exportRequestedKey: '', verifiedAt: 0, verifiedKey: '' });
    }
  });
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  const sketches = await p.$$eval('#ideaList li .sketch', (a) => a.map((s) => s.querySelectorAll('rect').length));
  ok(sketches.length === 8 && sketches.filter((n) => n === 4).length === 7 && sketches.includes(0) && await p.$eval('#ideaList li', (li) => /^Morning tune \(test\)/.test(li.textContent)),
    `Each idea shows a small picture of its melody (one bar per note; an idea with no notes a plain line), and its title still reads first (${sketches.join(' ')})`);
  ok(!(await p.$eval('#ideaSearch', (x) => x.hidden)), 'With more than six ideas a search box appears');
  await p.fill('#ideaSearch', 'river');
  const shown = await p.$$eval('#ideaList li:not([hidden])', (a) => a.map((li) => li.querySelector('.t').textContent));
  ok(shown.length === 1 && shown[0] === 'River hum (test)', `Typing “river” leaves only ${shown.join(', ')}`);
  await p.fill('#ideaSearch', 'nothing like this');
  ok(await p.$$eval('#ideaList li:not([hidden])', (a) => a.length) === 0 && !(await p.$eval('#ideaNone', (x) => x.hidden)), 'No match says so');
  await p.fill('#ideaSearch', '');
  ok(await p.$$eval('#ideaList li:not([hidden])', (a) => a.length) === 8 && await p.$eval('#ideaNone', (x) => x.hidden), 'Clearing the search shows them all again');
  await p.fill('#ideaSearch', 'xyz');
  await p.evaluate(async () => { for (const id of ['idea_look_6', 'idea_look_7']) { await SCCore.store.del('ideas', id); await SCCore.store.del('audio', id); } });
  await p.click('#nav [data-tab="songs"]'); await p.waitForFunction(() => SCCore.view === 'songs');
  await p.click('#nav [data-tab="capture"]'); await p.waitForFunction(() => SCCore.view === 'home');
  await p.waitForTimeout(200);
  ok(await p.$eval('#ideaSearch', (x) => x.hidden && x.value === '') && await p.$$eval('#ideaList li:not([hidden])', (a) => a.length) === 6, 'With six ideas left the search box goes away and no old search keeps hiding them');

  // 2. songs: a tile with the first letter, coloured by readiness
  await p.click('#nav [data-tab="songs"]');
  await p.click('#newSong');
  await p.waitForFunction(() => SCCore.view === 'write');
  await p.fill('#wTitle', 'Lantern Light (test)');
  await p.selectOption('#wReady', 'ready');
  await p.waitForTimeout(600);
  await p.click('#nav [data-tab="songs"]');
  await p.waitForFunction(() => SCCore.view === 'songs');
  await p.waitForSelector('#songList li');
  const tile = await p.$eval('#songList li', (li) => ({ cls: li.className, initial: li.querySelector('button').dataset.initial, before: getComputedStyle(li.querySelector('button'), '::before').content, text: li.querySelector('button').textContent }));
  ok(tile.cls === 'ready-ready' && tile.initial === 'L' && tile.before === '"L"' && /^Lantern Light \(test\)/.test(tile.text), 'A song shows a tile with its first letter, marked "ready to perform"; its title still reads first');

  // 3. the tuner's arc gauge: resting until it hears something
  await p.click('#nav [data-tab="tuner"]');
  await p.waitForFunction(() => SCCore.view === 'tuner');
  const gauge = await p.evaluate(() => ({ svg: !!document.querySelector('#tGauge'), idle: document.querySelector('#tNeedle').classList.contains('idle'), labels: [...document.querySelectorAll('#tGauge .tg-labels text')].map((t) => t.textContent).join(' ') }));
  ok(gauge.svg && gauge.idle && gauge.labels === '−50 −25 0 +25 +50', 'The tuner shows an arc from −50 to +50 cents with the needle resting');

  // 4. the metronome's lights
  await p.fill('#mBpm', '240');
  await p.selectOption('#mBeats', '3');
  await p.selectOption('#mSub', '2');
  await p.click('#mStart');
  await p.waitForFunction(() => document.querySelector('#mLights .met-light.lit'), null, { timeout: 3000 }).catch(() => {});
  const lights = await p.evaluate(() => ({ n: document.querySelectorAll('#mLights .met-light').length, accent: document.querySelectorAll('#mLights .met-light.accent').length, info: document.querySelector('#mInfo').textContent }));
  const seen = new Set();
  for (let i = 0; i < 12; i++) { await p.waitForTimeout(60); seen.add(await p.evaluate(() => [...document.querySelectorAll('#mLights .met-light')].findIndex((x) => x.classList.contains('lit')))); }
  ok(lights.n === 3 && lights.accent === 1 && seen.has(0) && seen.has(1) && seen.has(2) && /240 beats per minute, with eighth notes · presto \(fast\)\./.test(lights.info),
    `Three beats a bar: three lights, the first marked as the accent, lit in turn (${[...seen].sort().join(',')}); "${lights.info}"`);
  await p.click('#mStop');
  await p.waitForTimeout(400);
  ok(await p.$$eval('#mLights .met-light.lit', (a) => a.length) === 0 && await p.evaluate(() => !SCPerform.metronomeOn), 'Stop puts the lights out');
  const wide = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  ok(wide, 'Nothing scrolls sideways on a phone');
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
