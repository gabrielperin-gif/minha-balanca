// Guarda o app no celular para abrir mesmo sem internet.
// O cache guarda só os arquivos do app; os seus dados ficam no localStorage e não são afetados.
const CACHE = 'balanca-v10';
const FILES = [
  './',
  'index.html',
  'css/styles.css',
  'js/native.js',
  'js/okok.js',
  'js/body.js',
  'js/metrics.js',
  'js/garmin.js',
  'js/health.js',
  'js/foods-taco.js',
  'js/foods.js',
  'js/plan.js',
  'js/label.js',
  'js/today.js',
  'js/ai.js',
  'js/ai-ui.js',
  'js/sheets.js',
  'planilha.txt',
  'js/app.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Rede primeiro (pega atualizações), cache quando estiver offline.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html')))
  );
});
