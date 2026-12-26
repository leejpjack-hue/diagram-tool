const CACHE_NAME = 'diagram-tool-shell-v4';
const APP_SHELL = ['/', '/app/', '/manifest.webmanifest', '/favicon.svg'];
const NEVER_CACHE_PATHS = new Set(['/google64b6c4e267d551f7.html']);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function cacheableNavigationKey(pathname) {
  if (NEVER_CACHE_PATHS.has(pathname)) return null;
  if (pathname === '/app' || pathname.startsWith('/app/')) return '/app/';
  if (pathname === '/') return '/';
  if (pathname.endsWith('.html')) return pathname;
  return null;
}

function fallbackNavigationKey(pathname) {
  return pathname === '/app' || pathname.startsWith('/app/') ? '/app/' : '/';
}

function isCacheableResponse(response) {
  if (!response || !response.ok || response.type !== 'basic') return false;
  const cc = response.headers.get('cache-control') || '';
  return !/\bno-store\b/i.test(cc);
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;
  if (requestUrl.pathname.startsWith('/api/')) return;
  if (NEVER_CACHE_PATHS.has(requestUrl.pathname)) return;

  if (event.request.mode === 'navigate') {
    const cacheKey = cacheableNavigationKey(requestUrl.pathname);
    const fallbackKey = fallbackNavigationKey(requestUrl.pathname);
    event.respondWith(
      fetch(event.request)
        .then(response => {
          if (cacheKey && isCacheableResponse(response)) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(cacheKey, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(cacheKey || fallbackKey, { ignoreSearch: true, ignoreVary: true })
            .then(hit => hit || caches.match(fallbackKey, { ignoreSearch: true, ignoreVary: true })),
        ),
    );
    return;
  }

  event.respondWith(
    caches.match(event.request, { ignoreSearch: true, ignoreVary: true }).then(cached => cached || fetch(event.request).then(response => {
      if (isCacheableResponse(response)) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
      }
      return response;
    })),
  );
});
