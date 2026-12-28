// Lets ridgeline.html open with no signal. Network first, so a new version always wins when there is one.
// Terrain and photos are kept separately (js/ridge/terrain.js, "Spots kept for no signal").
const SHELL = 'ridgeline-shell', WAIT = 5000;
const LIBS = ['cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if(e.request.method !== 'GET' || (u.origin !== location.origin && !LIBS.includes(u.hostname))) return;
  e.respondWith((async () => {
    const box = await caches.open(SHELL), key = u.origin + u.pathname + u.search;
    try {
      const r = await Promise.race([fetch(e.request), new Promise((_, no) => setTimeout(() => no(new Error('slow')), WAIT))]);
      if(r.ok || r.type === 'opaque') box.put(key, r.clone());
      return r;
    } catch(err){ return await box.match(key) || fetch(e.request); }
  })());
});
