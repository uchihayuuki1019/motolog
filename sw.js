const CACHE_NAME = 'motolog-shell-v123';
const KEY_IMAGE_CACHE_NAME = 'motolog-key-images-v1';
const KEY_IMAGE_MAX_ENTRIES = 180;
const KEY_IMAGE_ROUTE_MARKER = '/__motolog_img_cache__/';
const NETWORK_FALLBACK_TIMEOUT_MS = 3500;

// アプリ起動に必要なすべてのローカルプログラム本体・スタイル・マニフェスト・アイコン（漏れなく全19件）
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
  './src/utils/mapsRouteUtils.js',
  './src/services/exchangeRate.js',
  './src/services/offlineStore.js',
  './src/services/supabaseClient.js',
  './src/services/repository.js',
  './src/ui/chart.js',
  './src/ui/lightbox.js',
  './src/ui/modals.js',
  './src/ui/tripMap.js',
];

async function trimKeyImageCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= KEY_IMAGE_MAX_ENTRIES) return;
  const overflow = keys.length - KEY_IMAGE_MAX_ENTRIES;
  for (let i = 0; i < overflow; i += 1) {
    await cache.delete(keys[i]);
  }
}

async function fetchAndStoreKeyImage(cache, cacheKeyReq, srcUrl) {
  if (!srcUrl || !/^https?:\/\//i.test(srcUrl)) {
    return null;
  }
  let res = null;
  try {
    res = await fetch(srcUrl, { mode: 'cors', credentials: 'omit' });
  } catch {
    res = null;
  }
  if (!res || (!res.ok && res.type !== 'opaque')) {
    try {
      res = await fetch(srcUrl, { mode: 'no-cors', credentials: 'omit' });
    } catch {
      return null;
    }
  }
  if (!res || (!res.ok && res.type !== 'opaque')) {
    return null;
  }
  try {
    await cache.put(cacheKeyReq, res.clone());
    await trimKeyImageCache(cache);
  } catch {
    // ストレージ上限超過時は古いキャッシュを一部空けて再試行
    const keys = await cache.keys();
    for (const oldKey of keys.slice(0, 10)) {
      await cache.delete(oldKey);
    }
    try {
      await cache.put(cacheKeyReq, res.clone());
    } catch {
      // ignore
    }
  }
  return res;
}

async function handleKeyImageRequest(request, url) {
  const cache = await caches.open(KEY_IMAGE_CACHE_NAME);
  const cacheKeyUrl = `${url.origin}${url.pathname}`;
  const cacheKeyReq = new Request(cacheKeyUrl, { method: 'GET' });

  // 2回目以降・オフライン時はキャッシュから即座に返却（通信待ちゼロ）
  const cached = await cache.match(cacheKeyReq);
  if (cached) {
    return cached;
  }

  // 未キャッシュ時のみ ?src= の Signed URL から取得して専用キャッシュへ保存（最大50件管理）
  const srcUrl = url.searchParams.get('src') || '';
  const fetched = await fetchAndStoreKeyImage(cache, cacheKeyReq, srcUrl);
  if (fetched) {
    return fetched;
  }
  return new Response('Image Not Cached', { status: 404, statusText: 'Not Found' });
}

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Network timeout'));
    }, timeoutMs);
    fetch(request)
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function matchAppShellCache(request, isNavigate) {
  const cache = await caches.open(CACHE_NAME);
  const exact = await cache.match(request, { ignoreSearch: true });
  if (exact) return exact;

  if (isNavigate) {
    const fallbackIndex =
      (await cache.match('./index.html', { ignoreSearch: true })) ||
      (await cache.match('./', { ignoreSearch: true }));
    if (fallbackIndex) return fallbackIndex;
  }
  return null;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        APP_SHELL_ASSETS.map(async (asset) => {
          const res = await fetch(new Request(asset, { cache: 'reload' }));
          if (!res || !res.ok) {
            throw new Error(`Failed to precache ${asset} (${res?.status || 'network error'})`);
          }
          await cache.put(asset, res);
        })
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
          .filter((key) => key !== CACHE_NAME && key !== KEY_IMAGE_CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data.type === 'PRECACHE_KEY_IMAGES' && Array.isArray(data.entries)) {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(KEY_IMAGE_CACHE_NAME);
        for (const entry of data.entries.slice(0, KEY_IMAGE_MAX_ENTRIES)) {
          if (!entry?.cacheUrl || !entry?.srcUrl) continue;
          const cacheKeyReq = new Request(entry.cacheUrl, { method: 'GET' });
          const exists = await cache.match(cacheKeyReq);
          if (exists) continue;
          await fetchAndStoreKeyImage(cache, cacheKeyReq, entry.srcUrl);
        }
      })()
    );
  } else if (data.type === 'CLEAR_KEY_IMAGE_CACHE') {
    event.waitUntil(caches.delete(KEY_IMAGE_CACHE_NAME).catch(() => {}));
  } else if (data.type === 'EVICT_KEY_IMAGE_PATHS' && Array.isArray(data.paths)) {
    event.waitUntil(
      (async () => {
        try {
          const cache = await caches.open(KEY_IMAGE_CACHE_NAME);
          const origin = self.location.origin;
          for (const raw of data.paths) {
            const p = String(raw || '').trim();
            if (!p) continue;
            const keyUrl = `${origin}${KEY_IMAGE_ROUTE_MARKER}${encodeURIComponent(p)}`;
            await cache.delete(new Request(keyUrl, { method: 'GET' })).catch(() => {});
          }
        } catch {
          // ignore
        }
      })()
    );
  } else if (data.type === 'GET_KEY_IMAGE_CACHE_STATS' && event.ports?.[0]) {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(KEY_IMAGE_CACHE_NAME);
        const keys = await cache.keys();
        const paths = keys
          .map((req) => {
            try {
              const u = new URL(req.url);
              const idx = u.pathname.indexOf(KEY_IMAGE_ROUTE_MARKER);
              if (idx < 0) return '';
              return decodeURIComponent(u.pathname.slice(idx + KEY_IMAGE_ROUTE_MARKER.length));
            } catch {
              return '';
            }
          })
          .filter(Boolean);
        event.ports[0].postMessage({
          count: keys.length,
          max: KEY_IMAGE_MAX_ENTRIES,
          paths,
        });
      })()
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // 外部API（Supabase REST/Auth/Realtime, 為替API, CDNなど）はそのままネットワーク直接アクセス
  if (url.origin !== self.location.origin) {
    return;
  }

  // 主要画像専用キャッシュプロキシ（車両メイン写真・旅ヘッダー画像・プロフィールアイコン / 最大50件）
  if (url.pathname.includes(KEY_IMAGE_ROUTE_MARKER)) {
    event.respondWith(handleKeyImageRequest(request, url));
    return;
  }

  // アイコンなど静的画像は Cache-First（オフライン・2回目以降を一瞬表示）
  if (/\.(png|jpg|jpeg|webp|svg|ico)$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request, { ignoreSearch: true });
        if (cached) return cached;
        try {
          const res = await fetch(request);
          if (res && res.ok && res.type === 'basic') {
            cache.put(request, res.clone());
          }
          return res;
        } catch {
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        }
      })
    );
    return;
  }

  // アプリ本体（HTML / JS / CSS / manifest.json）：
  // オンライン時は最新取得＆キャッシュ更新、オフライン／機内モード／タイムアウト時は即座にプリキャッシュから返却
  const isNavigate = request.mode === 'navigate';
  const isCodeAsset =
    isNavigate || /\.(html|js|css|json)$/.test(url.pathname) || url.pathname.endsWith('/');
  const fetchReq = isCodeAsset ? new Request(request, { cache: 'no-store' }) : request;

  event.respondWith(
    (async () => {
      try {
        const response = await fetchWithTimeout(fetchReq, NETWORK_FALLBACK_TIMEOUT_MS);
        if (response && response.ok && response.type === 'basic') {
          const cache = await caches.open(CACHE_NAME);
          const storeKey = isNavigate ? './index.html' : `${url.origin}${url.pathname}`;
          cache.put(storeKey, response.clone());
        }
        return response;
      } catch {
        const cached = await matchAppShellCache(request, isNavigate);
        if (cached) return cached;
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      }
    })()
  );
});
