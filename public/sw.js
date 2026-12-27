const SHELL_CACHE_PREFIX = 'books-app-v3-shell-';
const SHELL_CACHE = 'books-app-v3-shell-v45';
const AUDIO_CACHE = 'books-app-v3-audio-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith(SHELL_CACHE_PREFIX) && k !== SHELL_CACHE)
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  // Skip shell caching on localhost so Vite dev HMR is never cached
  const host = self.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return;

  // Cache mastered local audio files (/audio/*.mp3, /audio/*.wav) for instant 0ms offline playback
  const reqUrl = new URL(req.url);
  if (
    reqUrl.origin === self.location.origin &&
    reqUrl.pathname.includes('/audio/') &&
    !req.headers.has('range')
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(AUDIO_CACHE);
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh && fresh.status === 200) {
          cache.put(req, fresh.clone()).catch(() => {});
        }
        return fresh;
      })()
    );
    return;
  }

  const accept = req.headers.get('accept') || '';
  if (req.mode === 'navigate' || accept.includes('text/html')) {
    event.respondWith(
      (async () => {
        const canonicalUrl = new URL('./', self.registration.scope).href;
        try {
          // Force HTTP cache revalidation ('no-cache') so GitHub Pages max-age=600 never serves stale HTML
          const fresh = await fetch(canonicalUrl, {
            cache: 'no-cache',
            headers: { 'Cache-Control': 'no-cache' }
          });
          if (fresh && fresh.ok) {
            const cache = await caches.open(SHELL_CACHE);
            cache.put(canonicalUrl, fresh.clone()).catch(() => {});
            return fresh;
          }
        } catch {
          // Offline fallback below
        }
        const cache = await caches.open(SHELL_CACHE);
        const cached = (await cache.match(canonicalUrl)) || (await cache.match(req));
        if (cached) return cached;
        return fetch(req);
      })()
    );
  }
});

// Incoming Web Push notification from Shelf Smart Push Cloudflare Worker
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Time to Read',
    body: 'Take 10 quiet minutes with a book.',
    tag: 'books-app-v3-daily-streak',
    url: './'
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = { ...payload, ...parsed };
      }
    } catch {
      const txt = event.data.text();
      if (txt) payload.body = txt;
    }
  }

  const iconUrl = new URL('./icon-192.png?v=3.2.1', self.registration.scope).href;
  const uniqueTag = payload.tag || `books-app-v3-push-${Date.now()}`;

  event.waitUntil(
    self.registration.showNotification(payload.title || 'Time to Read', {
      body: payload.body || 'Take 10 quiet minutes with a book.',
      icon: iconUrl,
      tag: uniqueTag,
      data: {
        url: payload.url || './',
        bookId: typeof payload.bookId === 'number' ? payload.bookId : null
      }
    })
  );
});

// Tapping any Shelf push, book reminder, or timer notification focuses or launches the app
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};
  const relUrl = notifData.url || './';
  const targetUrlObj = new URL(relUrl, self.registration.scope);
  const targetUrl = targetUrlObj.href;
  const rawBookId =
    notifData.bookId !== null && notifData.bookId !== undefined
      ? Number(notifData.bookId)
      : targetUrlObj.searchParams.has('focusBookId')
      ? Number(targetUrlObj.searchParams.get('focusBookId'))
      : NaN;
  const focusBookId = Number.isFinite(rawBookId) && rawBookId > 0 ? rawBookId : null;

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true
      });
      for (const client of clientList) {
        if ('focus' in client) {
          if (focusBookId !== null && 'postMessage' in client) {
            client.postMessage({
              type: 'SHELF_NOTIFICATION_OPEN_BOOK',
              bookId: focusBookId
            });
          }
          await client.focus();
          return;
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
