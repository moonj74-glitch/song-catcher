// Checks a published copy of Song Catcher (for example the Netlify site) after a deploy:
//   node tests/check-live.js https://your-site.netlify.app/ [expected version]
// It opens the address in Chromium, then reports: the version shown, whether the offline copy is
// installed and the app opens with no connection, the security rule, the microphone, and errors.
// It never adds anything to the site; the test browser's storage is thrown away afterwards.
const { chromium } = require('./pw.js');
const URL = process.argv[2];
const want = process.argv[3] || require('../package.json').version;
if (!URL) { console.log('Usage: node tests/check-live.js <address> [expected version]'); process.exit(2); }
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const context = await browser.newContext({ permissions: ['microphone'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const res = await page.goto(URL, { waitUntil: 'load' });
  ok(res && res.ok(), `The address answers (${res && res.status()})`);
  await page.waitForFunction(() => window.SCCore && SCCore.db && SCCore.view === 'home', null, { timeout: 20000 });
  const ver = (await page.textContent('#ver')).trim();
  ok(ver.includes(want), `It shows version ${want} (${ver})`);
  ok(await page.evaluate(() => window.isSecureContext), 'It is a secure address (needed for the microphone and offline use)');
  const csp = await page.evaluate(() => (document.querySelector('meta[http-equiv="Content-Security-Policy"]') || {}).content || '');
  ok(/connect-src 'self'/.test(csp), 'The rule that forbids sending anything to outside services is in place');
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 20000 }).catch(() => {});
  const cache = await page.evaluate(async (v) => { const c = await caches.open('song-catcher-' + v); return (await c.keys()).length; }, want);
  ok(cache >= 14, `The offline copy of this version is saved (${cache} files)`);
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => window.SCCore && SCCore.db && SCCore.view === 'home', null, { timeout: 20000 }).catch(() => {});
  ok(await page.evaluate(() => !!(window.SCCore && SCCore.db)), 'With no connection at all, Song Catcher still opens');
  await context.setOffline(false);
  const mic = await page.evaluate(async () => { try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); return 'ok'; } catch (e) { return e.name; } });
  ok(mic === 'ok', `The microphone can be asked for (${mic}; a real phone shows its own permission question)`);
  ok(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
