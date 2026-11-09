// Song Catcher (SONG WRITERv3): the "Fast runs and ornaments" detection option on an iPhone-sized screen in
// Chromium with a fake microphone (not Safari): off for a new idea, stored with the idea only when ticked,
// used by Detect again, which keeps hand corrections; the recording and the recovery store are untouched.
// Runs its own server on port 8787.
const { chromium } = require('./pw.js');
const http = require('http'), path = require('path'), fs = require('fs');
const ROOT = path.resolve(process.env.SC_ROOT || path.join(__dirname, '..', 'song-catcher'));
const PORT = 8787, URL = `http://localhost:${PORT}/`;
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

const ready = (p) => p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0 && document.querySelector('#progress').hidden, null, { timeout: 20000 });

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + MARY, '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 390, height: 844 } });
  const p = await context.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(URL);
  await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#btnRecord'); await p.waitForTimeout(2600); await p.click('#btnStop'); await ready(p);
  await p.waitForTimeout(500);
  const stored = () => p.evaluate(async () => { const i = SongCatcher.cur.idea, s = await SCCore.store.get('ideas', i.id), a = await SCCore.store.get('audio', i.id);
    return { orn: s.ornaments, hasKey: 'ornaments' in s, notes: JSON.stringify(s.notes.map((n) => [n.start, n.end, n.midi, !!n.edited])), crc: SC.crc32(new Uint8Array(a.buf)), audioCrc: s.audioCrc,
      sessions: (await SCCore.store.all('sessions')).length, chunks: (await SCCore.store.keys('chunks')).length }; });
  const s0 = await stored();
  ok(!s0.hasKey && !(await p.isChecked('#ornaments')) && await p.isVisible('#ornHint'), 'A new idea has "Fast runs and ornaments" off (nothing stored), with a plain explanation beside it');
  // a correction of the user's: the second note moved up a semitone
  await p.evaluate(() => document.querySelector('#roll').scrollIntoView({ block: 'center' })); await p.waitForTimeout(200);
  const nb = await p.evaluate(() => SongCatcher.noteBox(1));
  await p.mouse.click((nb.x0 + nb.x1) / 2, nb.y); await p.waitForTimeout(150);
  await p.evaluate(() => SongCatcher.act('up')); await p.waitForTimeout(800);
  const s1 = await stored(), corrected = JSON.parse(s1.notes).filter((n) => n[3]);
  ok(corrected.length === 1, `One note corrected by hand (${JSON.stringify(corrected)})`);
  await p.check('#ornaments'); await p.waitForTimeout(800);
  const s2 = await stored();
  ok(s2.orn === true && s2.notes === s1.notes, 'Ticking the option stores it with the idea and changes no note by itself');
  await p.click('#btnReanalyze'); await p.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 20000 }); await p.waitForTimeout(800);
  const s3 = await stored(), after = JSON.parse(s3.notes);
  ok(corrected.every((c) => after.some((n) => JSON.stringify(n) === JSON.stringify(c))) && after.length > 0, `Detect again with the option keeps the hand correction exactly (${after.length} notes)`);
  ok(s3.crc === s0.crc && s3.audioCrc === s0.audioCrc && s3.sessions === 0 && s3.chunks === 0, 'The recording is byte for byte the same, and no recording pieces are left behind');
  await p.reload(); await p.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
  await p.click('#ideaList li button'); await ready(p);
  ok(await p.isChecked('#ornaments'), 'Reopened, the idea still has the option ticked');
  // a Song Catcher copy carries the option; restoring checks it: true kept, false read as off, anything else refused
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#xCopy')]);
  const copyFile = path.join(require('os').tmpdir(), 'sc-runs-copy.json'); await dl.saveAs(copyFile);
  const copy = JSON.parse(fs.readFileSync(copyFile, 'utf8'));
  ok(copy.items && copy.items[0] && copy.items[0].idea.ornaments === true, 'A Song Catcher copy made with the option on carries it');
  const restoreInto = async (mutate) => {
    const c = JSON.parse(JSON.stringify(copy)); mutate(c.items[0].idea);
    const f = path.join(require('os').tmpdir(), 'sc-runs-variant.json'); fs.writeFileSync(f, JSON.stringify(c));
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }), q = await ctx.newPage();
    q.on('pageerror', (e) => errors.push(e.message));
    await q.goto(URL); await q.waitForFunction(() => window.SCCore && SCCore.view === 'home' && SCCore.db, null, { timeout: 15000 });
    await q.setInputFiles('#fileRestore', f);
    await q.waitForFunction(() => /restor|could not|refus|damaged|Nothing/i.test(document.querySelector('#notice').textContent), null, { timeout: 15000 }); await q.waitForTimeout(600);
    const out = await q.evaluate(async () => ({ notice: document.querySelector('#notice').textContent, ideas: (await SCCore.store.all('ideas')).map((i) => ({ has: 'ornaments' in i, v: i.ornaments })) }));
    await ctx.close(); return out;
  };
  const rTrue = await restoreInto(() => {}), rFalse = await restoreInto((i) => { i.ornaments = false; }), rBad = await restoreInto((i) => { i.ornaments = 'yes'; });
  ok(rTrue.ideas.length === 1 && rTrue.ideas[0].v === true, 'Restored into an empty library, the idea keeps the option on');
  ok(rFalse.ideas.length === 1 && !rFalse.ideas[0].has, 'A copy saying "false" restores as off (stored as absent)');
  ok(rBad.ideas.length === 0 && /detection option is damaged/.test(rBad.notice), `A copy with a damaged option value is refused, and says why ("${rBad.notice.slice(0, 140)}")`);
  await p.uncheck('#ornaments'); await p.waitForTimeout(800);
  const s4 = await stored();
  ok(!s4.hasKey && s4.notes === s3.notes, 'Unticking removes it again (stored as absent, like an idea that never had it) and changes no note');
  const box = await p.evaluate(() => { const r = document.querySelector('#ornaments').getBoundingClientRect(), l = document.querySelector('#ornaments').closest('label').getBoundingClientRect(); return { w: r.width, h: r.height, lh: l.height }; });
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth) && box.w >= 20 && box.h >= 20 && box.lh >= 22,
    `On a phone-sized screen the Detection card does not scroll sideways, and the option's box is easy to hit (${box.w}x${box.h} px, row ${Math.round(box.lh)} px)`);
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close(); server.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
