const CACHE = "sprawdz-v10";
const SHELL = ["./", "index.html", "style.css", "app.js", "data.js", "manifest.webmanifest",
  "vendor/barcode-detector.js", "vendor/zxing_reader.wasm",
  "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/icon-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (url.origin === location.origin) {
    // pliki aplikacji: najpierw sieć (żeby dostawać poprawki), gdy brak sieci — z pamięci
    e.respondWith(fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match("index.html"))));
  } else if (/images\.openfoodfacts\.org$/.test(url.hostname)) {
    // zdjęcia produktów: z pamięci, jeśli są
    e.respondWith(caches.open("sprawdz-img").then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => { if (r.ok || r.type === "opaque") c.put(e.request, r.clone()); return r; }))));
  }
});
