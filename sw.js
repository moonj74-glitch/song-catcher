/* Song Catcher offline support. The app's files are kept together, one version at a time, so the
   app opens at once even with no signal or a weak one. A new version is fetched in the background
   and used the next time Song Catcher opens. Recordings are never stored here; they live in the
   browser's own storage. */
const CACHE = 'song-catcher-0.10.3-draft-2';
const FILES = ['./', 'index.html', 'style.css', 'detect.js', 'songs.js', 'suite.js', 'tuner.js', 'app.js', 'library.js', 'perform.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('song-catcher-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const saved = await c.match(e.request, { ignoreSearch: true });
    if (saved) return saved;
    try {
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone()); // never keep an error page in place of a working file
      return r;
    } catch (err) {
      return (e.request.mode === 'navigate' && (await c.match('index.html'))) || Response.error();
    }
  }));
});
