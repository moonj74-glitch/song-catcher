const { chromium } = require('./pw.js');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(require('url').pathToFileURL(require('path').resolve(__dirname, '../song-catcher/index.html')).href);
  await p.setInputFiles('#fileAudio', __dirname + '/mary.wav');
  await p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0, null, { timeout: 15000 });
  const notes = await p.evaluate(() => SongCatcher.cur.idea.notes.length);
  console.log('file:// open, notes:', notes, 'errors:', errs.length);
  await b.close();
  const ok = notes > 0 && errs.length === 0;
  console.log(ok ? 'ALL PASSED' : 'FAILED' + (errs.length ? ': ' + errs.join(' | ') : ': no notes found'));
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
