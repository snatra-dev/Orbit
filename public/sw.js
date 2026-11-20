/*
 * Orbit service worker. Deliberately small:
 *  - Page navigations always go to the network (data is private and changes often);
 *    when the network is down, the cached /offline page is shown instead.
 *  - Hashed build assets (/_next/static/…) are cached once, since they never change.
 *  - Nothing else (no API or page data) is cached.
 *  - Push (Phase 5): shows reminders; "Mark done" / "Snooze" call /api/push/action with the
 *    session cookie; a tap opens (or focuses) the app at the notification's URL.
 * Bump VERSION when this file's caching behaviour changes.
 */
const VERSION = "v2";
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

// ---------------------------------------------------------------------------
// Push notifications (Phase 5)
// ---------------------------------------------------------------------------

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Orbit", body: event.data ? event.data.text() : "" };
  }
  const options = {
    body: data.body || "",
    tag: data.tag || "orbit",
    renotify: true,
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    data: { url: data.url || "/today", itemId: data.itemId || null },
    actions: data.itemId
      ? [
          { action: "done", title: "Mark done" },
          { action: "snooze", title: "Snooze to tomorrow" },
        ]
      : [],
  };
  event.waitUntil(self.registration.showNotification(data.title || "Orbit", options));
});

async function openApp(url) {
  const target = new URL(url, self.location.origin).href;
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of windows) {
    if (new URL(client.url).origin === self.location.origin && "focus" in client) {
      await client.focus();
      if ("navigate" in client) return client.navigate(target);
      return client;
    }
  }
  return self.clients.openWindow(target);
}

self.addEventListener("notificationclick", (event) => {
  const { url, itemId } = event.notification.data || {};
  event.notification.close();
  if ((event.action === "done" || event.action === "snooze") && itemId) {
    event.waitUntil(
      fetch("/api/push/action", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ itemId, action: event.action }),
      })
        .then((res) => {
          // Not signed in on this device, or the item is gone: open the app instead.
          if (!res.ok) return openApp(url || "/today");
          return undefined;
        })
        .catch(() => openApp(url || "/today")),
    );
    return;
  }
  event.waitUntil(openApp(url || "/today"));
});
