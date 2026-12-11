// Guarda la app en el dispositivo para que funcione sin internet.
// Cuando subas cambios, aumenta el número de VERSION para que todos reciban la nueva versión.
const VERSION = "editorpdf-v1";
const FILES = [
  "./", "index.html", "styles.css", "app.js", "manifest.webmanifest",
  "icon.svg", "icon-192.png", "icon-512.png",
  "lib/pdf.min.js", "lib/pdf.worker.min.js", "lib/pdf-lib.min.js", "lib/jszip.min.js",
  "fonts/ibm-plex-sans-latin-400-normal.woff2", "fonts/ibm-plex-sans-latin-600-normal.woff2", "fonts/ibm-plex-mono-latin-500-normal.woff2",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Primero intenta la red (para tener siempre lo último) y, sin conexión, usa la copia guardada.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
