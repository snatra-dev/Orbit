/*
 * Orbit service worker. Deliberately small:
 *  - Page navigations always go to the network (data is private and changes often);
 *    when the network is down, the cached /offline page is shown instead.
 *  - Hashed build assets (/_next/static/…) are cached once, since they never change.
 *  - Nothing else (no API or page data) is cached.
 * Phase 5 adds the push-notification handlers here.
 * Bump VERSION when this file's caching behaviour changes.
 */
const VERSION = "v1";
const SHELL_CACHE = `orbit-shell-${VERSION}`;
const STATIC_CACHE = `orbit-static-${VERSION}`;
const SHELL = ["/offline", "/icons/icon-192.png", "/icons/favicon-32.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("orbit-") && key !== SHELL_CACHE && key !== STATIC_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match("/offline");
        return cached ?? new Response("You're offline.", { status: 503, headers: { "Content-Type": "text/plain" } });
      }),
    );
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      }),
    );
  }
});
