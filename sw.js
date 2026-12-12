const CACHE_NAME = 'motolog-shell-v34';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './config.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './src/styles/main.css',
  './src/app.js',
  './src/utils/bikeKnowledge.js',
  './src/utils/currency.js',
  './src/utils/fuelCalculator.js',
  './src/utils/imageCompressor.js',
  './src/services/exchangeRate.js',
  './src/services/supabaseClient.js',
  './src/services/repository.js',
  './src/ui/chart.js',
  './src/ui/lightbox.js',
  './src/ui/modals.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        APP_SHELL_ASSETS.map((asset) =>
          fetch(new Request(asset, { cache: 'reload' })).then((res) => {
            if (res && res.ok) {
              return cache.put(asset, res);
            }
          })
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // 外部API（Supabase, 為替API, CDNなど）は常にネットワーク直接アクセス
  if (url.origin !== self.location.origin) {
    return;
  }

  // アプリコード・設定（HTML/JS/CSS/JSON）はオンライン時にHTTPキャッシュを使わず常に最新取得し、オフライン時のみキャッシュ使用
  const isCodeAsset =
    request.mode === 'navigate' ||
    /\.(html|js|css|json)$/.test(url.pathname) ||
    url.pathname.endsWith('/');
  const networkFetch = isCodeAsset
    ? fetch(new Request(request, { cache: 'no-store' }))
    : fetch(request);

  event.respondWith(
    networkFetch
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(() =>
        caches.match(request, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          if (request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        })
      )
  );
});
