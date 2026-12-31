// Offline-Betrieb: immer zuerst das Netz fragen (damit Updates sofort ankommen),
// bei fehlendem oder zu langsamem Netz die zuletzt geladene Fassung nehmen.

// Bei jeder Änderung an style.css oder einer .js-Datei hochzählen, ebenso alle „?v=“ in index.html
// und in den import-Zeilen. So mischt der Browser nie alte und neue Dateien. `npm test` prüft das.
const VERSION = 3;
const CACHE = `biertracker-v${VERSION}`;
const v = (file) => `${file}?v=${VERSION}`;
const FILES = [
  "./", v("style.css"), v("app.js"), v("logic.js"), v("mat.js"), v("ui.js"), v("store.js"),
  v("account.js"), v("cloud.js"), v("firebase-config.js"), "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png",
  "fonts/passion-one-latin-400-normal.woff2",
  "fonts/barlow-latin-400-normal.woff2", "fonts/barlow-latin-600-normal.woff2",
];
const TIMEOUT = 3000;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith("biertracker-") && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;

  const fromNet = fetch(request).then(async (response) => {
    if (response.ok) await (await caches.open(CACHE)).put(request, response.clone());
    return response;
  });
  event.waitUntil(fromNet.catch(() => {}));

  event.respondWith((async () => {
    const slow = new Promise((resolve) => setTimeout(resolve, TIMEOUT));
    const response = await Promise.race([fromNet.catch(() => undefined), slow]);
    return response ?? (await caches.match(request, { ignoreSearch: request.mode === "navigate" })) ?? fromNet;
  })());
});
