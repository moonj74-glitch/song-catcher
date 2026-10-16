const { chromium } = require('./pw.js');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('file://' + require('path').resolve(__dirname, '../song-catcher/index.html'));
  await p.setInputFiles('#fileAudio', __dirname + '/mary.wav');
  await p.waitForFunction(() => SongCatcher.cur && SongCatcher.cur.idea.analyzedAt > 0, null, { timeout: 15000 });
  console.log('file:// open, notes:', await p.evaluate(() => SongCatcher.cur.idea.notes.length), 'errors:', errs.length);
  await b.close();
})();
