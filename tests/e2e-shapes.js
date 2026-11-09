// Song Catcher v0.7.0: chord shapes (diagrams) for a song's chart, in Write, on stage and on a
// printed chart: the shapes played with the arrangement's capo and tuning. Phone-sized screen.
// Runs its own server on port 8779. (Chromium, not Safari.)
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'sc-shapes');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8779, URL = `http://localhost:${PORT}/`;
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
const CHART = '{c: Verse}\n[G]Down the [C]river [D]road I [G]go\n[Em]Where the [Bm]willows [Am7]bend so [D7]low';
const shapes = (p, sel = '#wShapes') => p.$$eval(`${sel} figure.shape`, (a) => a.map((f) => f.querySelector('figcaption b').textContent + (f.querySelector('figcaption small') ? '(' + f.querySelector('figcaption small').textContent + ')' : '') + '=' + (f.querySelector('svg') ? f.querySelector('svg').getAttribute('aria-label').split(': ')[1].replace(/ /g, '') : 'none')));
async function modalPick(p, titleRe, sel) {
  await p.waitForFunction((s) => document.querySelector('#modal').open && new RegExp(s).test(document.querySelector('#mdTitle').textContent), titleRe.source, { timeout: 8000 });
  await p.click('#mdButtons ' + sel);
  await p.waitForTimeout(100);
}
const arrSel = (p, label, v) => p.selectOption(`#wArrangements select[aria-label="${label}"]`, v);

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => { window.__prints = 0; window.print = () => { window.__prints++; }; });
  const p = await context.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(URL);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#nav [data-tab="songs"]');
  await p.click('#newSong');
  await p.waitForFunction(() => SCCore.view === 'write');
  ok(await p.$eval('#wShapes', (b) => b.hidden), 'A song with no chords yet shows no chord shapes');
  await p.fill('#wTitle', 'Shape Song (test)');
  await p.fill('#wDraft', CHART);
  await p.waitForTimeout(500);

  // 1. Write: one diagram per chord, in the order they first appear
  let s = await shapes(p);
  ok(s.join(' ') === 'G=320003 C=x32010 D=xx0232 Em=022000 Bm=x24432 Am7=x02010 D7=xx0212' && /^Chord shapes in standard tuning\.$/.test(await p.textContent('#wShapes .shapes-note')),
    `Write shows the shape of each chord in the chart, once, in order: ${s.join(' ')}`);
  ok(await p.$eval('#wShapes figure:nth-child(5) svg', (svg) => svg.querySelectorAll('rect').length === 1), 'Bm is drawn with its barre');
  // (v0.9.2) syllable counts in Write's preview, a writing aid: about how many in each line, remembered, never on stage
  ok(await p.$eval('#wDraft', (x) => x.maxLength) === 250000, '(v0.9.5) The draft holds at most 250,000 characters, the most a backup can carry in one song');
  ok(await p.$$eval('#wPreview .ch-syl', (a) => a.length) === 0, 'Syllable counts are off at first');
  await p.check('#wSyl'); await p.waitForTimeout(200);
  const syl = await p.$$eval('#wPreview .ch-syl', (a) => a.map((x) => x.textContent + ':' + x.title));
  ok(syl.join(' | ') === '7:About 7 syllables | 7:About 7 syllables' && await p.evaluate(async () => (await SCCore.store.get('settings', 'syllables')).value === true),
    `"Count syllables" puts about how many syllables each line has beside it, chords left out (${syl.map((x) => x.split(':')[0]).join(', ')}), and is remembered`);
  // 2. a capo: the shapes stay the shapes played, and say what they sound like
  await arrSel(p, 'Capo', '2');
  await p.waitForTimeout(300);
  s = await shapes(p);
  ok(s[0] === 'G(sounds A)=320003' && s[4] === 'Bm(sounds C#m)=x24432' && /capo 2: frets count from the capo/.test(await p.textContent('#wShapes .shapes-note')),
    `With capo 2 the chart's chords are the shapes played; each says what it sounds like (${s[0]}, ${s[4]})`);
  await arrSel(p, 'Chords in the chart are', 'sounding');
  await p.waitForTimeout(300);
  s = await shapes(p);
  ok(s[0] === 'F(sounds G)=133211' && s[1] === 'Bb(sounds C)=x13331', `When the chart has the sounding chords, the shapes are those chords two frets down, with their usual names when the song has no key (${s.slice(0, 2).join(' ')})`);
  await arrSel(p, 'Chords in the chart are', 'shapes');
  await arrSel(p, 'Capo', '0');
  // 3. another tuning: worked-out shapes, said to be one way to play them
  await arrSel(p, 'Tuning', 'dadgad');
  await p.waitForTimeout(300);
  s = await shapes(p);
  const note = await p.textContent('#wShapes .shapes-note');
  ok(s.length === 7 && s.every((x) => !x.endsWith('=none')) && s[0] !== 'G=320003' && /Chord shapes in DADGAD\. Worked out for this tuning: one way to play each chord\./.test(note),
    `DADGAD: a shape for every chord, worked out for the tuning (${s.slice(0, 3).join(' ')})`);
  await arrSel(p, 'Tuning', 'halfDown');
  await p.waitForTimeout(300);
  ok((await shapes(p))[0] === 'G=320003' && /Standard chord shapes \(the guitar is tuned a half step down\)/.test(await p.textContent('#wShapes .shapes-note')), 'Tuned a half step down: the standard shapes');
  await arrSel(p, 'Tuning', 'custom');
  await p.waitForTimeout(300);
  ok(/not drawn for a custom tuning/.test(await p.textContent('#wShapes')) && (await shapes(p)).length === 0, 'A custom tuning says shapes are not drawn rather than drawing wrong ones');
  await arrSel(p, 'Tuning', 'standard');
  await p.waitForTimeout(300);

  // 4. printing: shapes only when the layout asks for them
  await p.click('#wPrint');
  await p.waitForTimeout(200);
  ok(await p.evaluate(() => window.__prints === 1 && !document.querySelector('#printArea .print-shapes')), 'Printing as before: no chord shapes unless the layout asks for them');
  await p.click('#wLayout');
  await p.waitForFunction(() => document.querySelector('#modal').open);
  await p.selectOption('#mdBody select >> nth=8', 'true');
  await p.click('#mdButtons button:has-text("Save layout")');
  await p.waitForTimeout(200);
  await p.click('#wPrint');
  await p.waitForTimeout(200);
  const printed = await p.evaluate(() => ({ n: window.__prints, shapes: [...document.querySelectorAll('#printArea .print-shapes figure b')].map((b) => b.textContent).join(' ') }));
  ok(printed.n === 2 && printed.shapes === 'G C D Em Bm Am7 D7', `With "Chord shapes on printed charts" chosen in Chart layout, the printed chart has them under the title (${printed.shapes})`);

  // 5. on stage: off at first, a Shapes button shows them, and the choice is remembered
  await p.click('#wSaveVersion');
  await modalPick(p, /Save as a version/, 'button[data-value="true"]');
  await modalPick(p, /Use it for performance/, 'button[data-value="true"]');
  await p.click('#nav [data-tab="perform"]');
  await p.click('#newSetlist');
  await p.waitForFunction(() => document.querySelectorAll('#setlistList button').length === 1);
  await p.fill('#sAddSearch', 'shape');
  await p.click('#sAddResults button:has-text("Shape Song")');
  await p.click('#sStart');
  await modalPick(p, /Prepare the show first/, 'button[data-value="true"]');
  await p.waitForFunction(() => SCCore.view === 'stage');
  ok(await p.$$eval('#stChart .stage-shapes', (a) => a.length) === 0 && await p.$eval('#stShapes', (b) => b.getAttribute('aria-pressed')) === 'false', 'On stage the shapes are off at first');
  ok(await p.$$eval('#stChart .ch-syl', (a) => a.length) === 0, 'Syllable counts never show on stage');
  await p.click('#stShapes');
  await p.waitForTimeout(300);
  const onStage = await shapes(p, '#stChart .stage-shapes');
  ok(!/Returned to your performance/.test(await p.textContent('#stNotice')), 'Showing the shapes does not claim the show was reopened');
  ok(onStage.length === 7 && await p.$eval('#stShapes', (b) => b.getAttribute('aria-pressed')) === 'true' && await p.$eval('#stChart', (c) => c.firstElementChild.classList.contains('stage-shapes') && /willows/.test(c.textContent)), `"Shapes" shows them above the words (${onStage.length} chords)`);
  await p.reload();
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'stage', null, { timeout: 15000 });
  await p.waitForTimeout(300);
  ok((await shapes(p, '#stChart .stage-shapes')).length === 7, 'Reopening the show keeps the shapes shown');
  await p.click('#stShapes');
  await p.waitForTimeout(300);
  ok(await p.$$eval('#stChart .stage-shapes', (a) => a.length) === 0, 'Tapping Shapes again hides them');
  const wide = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  ok(wide, 'Nothing scrolls sideways on a phone');
  await p.screenshot({ path: path.join(OUT, 'shapes-stage.png') });
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
