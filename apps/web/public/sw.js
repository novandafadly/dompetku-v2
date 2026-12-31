/* Sakuvo v2 Service Worker (S18) — PWA offline-baca + pembersihan cache wajib saat logout. */
'use strict';

const STATIC_CACHE = 'dompetku-static-v3';
const PAGES_CACHE = 'dompetku-pages-v1';
const USER_CACHE_PREFIX = 'dompetku-pages-';

// Salinan halaman diambil ulang di latar sesudah pindah tab, paling cepat sekali per jeda ini.
const WARM_MIN_AGE_MS = 5 * 60 * 1000;
const WARM_DELAY_MS = 2500;
const HOME_PATH = '/pribadi/beranda';

const SPACE_PATH_RE = /^\/(pribadi|bersama)(\/|$)/;
const NEVER_CACHE_PATH_RE = /\/(struk|ekspor)([^/]*(\/|$))/;
const STATIC_ASSET_RE =
  /^(\/_next\/static\/|\/icons\/|\/meong\/|\/brand\/|\/manifest\.webmanifest$|\/icon\.svg$|\/apple-icon\.png$)/;

const OFFLINE_HTML = `<!doctype html>
<html lang="id" data-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Sedang offline · Sakuvo</title>
<style>
  body { margin:0; min-height:100vh; display:grid; place-items:center; padding:24px;
         background:#0c0f14; color:#e6edf3; font-family:system-ui,-apple-system,sans-serif; }
  main { max-width:360px; background:#141922; border:1px solid #263040; border-radius:16px; padding:24px; }
  h1 { margin:0 0 8px; font-size:18px; line-height:1.3; }
  p { margin:0 0 16px; font-size:14px; line-height:1.5; color:#9aa6b8; }
  a { display:inline-flex; align-items:center; justify-content:center; min-height:44px;
      padding:0 16px; border-radius:10px; border:1px solid #2d3a4d; background:#1b2330;
      color:#e6edf3; font-weight:600; font-size:14px; text-decoration:none; }
</style>
</head>
<body>
  <main>
    <h1>Sedang offline</h1>
    <p>Halaman ini belum tersimpan di perangkat. Hubungkan internet lalu muat ulang, atau buka halaman yang sempat dilihat.</p>
    <a href="">Coba muat ulang</a>
  </main>
</body>
</html>`;

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('dompetku-') && k !== STATIC_CACHE && k !== PAGES_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// Pengambilan latar yang masih berjalan saat cache dibersihkan (Keluar, sesi habis) dibatalkan dan
// tidak boleh menulis hasilnya sesudahnya.
let epoch = 0;
const inflight = new Set();
const warming = new Set();

function abortBackground() {
  epoch += 1;
  for (const c of inflight) c.abort();
  inflight.clear();
  warming.clear();
}

async function clearUserCaches() {
  abortBackground();
  const keys = await caches.keys();
  await Promise.all(
    keys.filter((k) => k.startsWith(USER_CACHE_PREFIX)).map((k) => caches.delete(k)),
  );
}

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'CLEAR_USER_CACHES') return;
  const replyPort = event.ports && event.ports[0];
  event.waitUntil(
    clearUserCaches().finally(() => {
      if (replyPort) replyPort.postMessage({ ok: true });
    }),
  );
});

function isRscRequest(request, url) {
  return (
    request.headers.has('RSC') ||
    request.headers.has('Next-Action') ||
    request.headers.has('Next-Router-State-Tree') ||
    url.searchParams.has('_rsc')
  );
}

function isSessionLost(res) {
  if (!res) return false;
  try {
    return res.redirected && new URL(res.url).pathname.startsWith('/masuk');
  } catch {
    return false;
  }
}

function cacheableHtml(res) {
  if (!res || res.status !== 200 || res.type !== 'basic' || res.redirected) return false;
  const finalUrl = new URL(res.url);
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  return (
    SPACE_PATH_RE.test(finalUrl.pathname) &&
    !NEVER_CACHE_PATH_RE.test(finalUrl.pathname) &&
    ct.includes('text/html')
  );
}

/** Ambil halaman ruang di latar (tanpa navigasi) dan simpan salinannya; gagal = diam. */
async function refillPage(pathname) {
  const startEpoch = epoch;
  const ctrl = new AbortController();
  inflight.add(ctrl);
  try {
    const res = await fetch(pathname, {
      credentials: 'same-origin',
      headers: { Accept: 'text/html' },
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (startEpoch !== epoch) return;
    if (isSessionLost(res)) {
      await clearUserCaches();
      return;
    }
    if (!cacheableHtml(res)) return;
    const cache = await caches.open(PAGES_CACHE);
    if (startEpoch !== epoch) return;
    await cache.put(new Request(new URL(pathname, self.location.origin).href), stripSetCookie(res));
  } catch {
    // Luring atau dibatalkan: salinan lama (bila ada) tetap seperti adanya.
  } finally {
    inflight.delete(ctrl);
  }
}

async function dropSpaceCopies(spaces) {
  const cache = await caches.open(PAGES_CACHE);
  const keys = await cache.keys();
  await Promise.all(
    keys
      .filter((k) => spaces.some((sp) => new URL(k.url).pathname.startsWith('/' + sp + '/')))
      .map((k) => cache.delete(k)),
  );
}

/** Sesudah tulis berhasil: salinan angka lama dibuang, Beranda diambil ulang. */
async function afterMutation(spaceOfAction) {
  const spaces = spaceOfAction === 'pribadi' ? ['pribadi', 'bersama'] : ['bersama', 'pribadi'];
  const startEpoch = epoch;
  await dropSpaceCopies(spaces);
  for (const sp of spaces) {
    if (startEpoch !== epoch) return; // Keluar atau sesi habis sementara itu
    await refillPage('/' + sp + '/beranda');
  }
}

/** Sesudah pindah tab (permintaan RSC): halaman itu disimpan saat senggang, dibatasi per 5 menit. */
async function warmPage(pathname) {
  if (warming.has(pathname)) return;
  warming.add(pathname);
  const startEpoch = epoch;
  try {
    await new Promise((r) => setTimeout(r, WARM_DELAY_MS));
    if (startEpoch !== epoch) return;
    const cache = await caches.open(PAGES_CACHE);
    const have = await cache.match(new Request(new URL(pathname, self.location.origin).href));
    if (have) {
      const at = Date.parse(have.headers.get('date') || '');
      if (!Number.isNaN(at) && Date.now() - at < WARM_MIN_AGE_MS) return;
    }
    await refillPage(pathname);
  } finally {
    warming.delete(pathname);
  }
}

async function handleStatic(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res && res.status === 200 && res.type === 'basic') {
    cache.put(request, res.clone()).catch(() => undefined);
  }
  return res;
}

function stripSetCookie(res) {
  if (!res.headers.has('set-cookie')) return res;
  const headers = new Headers(res.headers);
  headers.delete('set-cookie');
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

async function handleSpaceNavigation(request, url) {
  const cache = await caches.open(PAGES_CACHE);
  try {
    const res = await fetch(request);
    if (isSessionLost(res)) {
      await clearUserCaches();
      return res;
    }
    if (res && res.status === 200 && res.type === 'basic' && !res.redirected) {
      const finalUrl = new URL(res.url || url.href);
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (
        SPACE_PATH_RE.test(finalUrl.pathname) &&
        !NEVER_CACHE_PATH_RE.test(finalUrl.pathname) &&
        ct.includes('text/html')
      ) {
        cache.put(request, stripSetCookie(res.clone())).catch(() => undefined);
      }
    }
    return res;
  } catch {
    const cached = (await cache.match(request)) || (await cache.match(url.pathname));
    if (cached) return cached;
    return new Response(OFFLINE_HTML, {
      status: 503,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Tulis lewat Server Action: bila berhasil, salinan halaman ruang itu dibuang dan Beranda
  // diambil ulang di latar. Tulis lain tidak disentuh.
  if (request.method === 'POST') {
    const m = SPACE_PATH_RE.exec(url.pathname);
    if (m && request.headers.has('Next-Action')) {
      event.respondWith(
        fetch(request).then((res) => {
          if (res.ok) event.waitUntil(afterMutation(m[1]));
          return res;
        }),
      );
    }
    return;
  }
  if (request.method !== 'GET') return;
  if (url.pathname.startsWith('/api/')) return;
  if (NEVER_CACHE_PATH_RE.test(url.pathname)) return;
  if (isRscRequest(request, url)) {
    // Pindah tab di dalam app: halaman tujuan disimpan sebagai HTML saat senggang.
    if (
      request.headers.has('RSC') &&
      !request.headers.has('Next-Router-Prefetch') &&
      SPACE_PATH_RE.test(url.pathname) &&
      !NEVER_CACHE_PATH_RE.test(url.pathname)
    ) {
      event.waitUntil(warmPage(url.pathname));
    }
    return;
  }

  // Ikon aplikasi membuka `/`: tanpa jaringan, langsung ke Beranda yang sempat disimpan.
  if (request.mode === 'navigate' && url.pathname === '/') {
    event.respondWith(
      fetch(request).catch(() => Response.redirect(new URL(HOME_PATH, url.origin).href, 307)),
    );
    return;
  }

  if (STATIC_ASSET_RE.test(url.pathname)) {
    event.respondWith(handleStatic(request));
    return;
  }

  if (request.mode === 'navigate' && SPACE_PATH_RE.test(url.pathname)) {
    event.respondWith(handleSpaceNavigation(request, url));
  }
});
