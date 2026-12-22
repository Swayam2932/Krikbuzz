const CACHE = "krikbuzz-v1";

/** Saves the page and its scripts, so the last scorecard opens with no network. */
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const page = await fetch("/");
      const html = await page.clone().text();
      await cache.put("/", page);
      await cache.addAll([...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api")) return;
  const save = async (key, response) => {
    if (response.ok) await (await caches.open(CACHE)).put(key, response.clone());
    return response;
  };
  if (event.request.mode === "navigate") {
    event.respondWith(fetch(event.request).then((r) => save("/", r)).catch(() => caches.match("/")));
  } else if (url.pathname.startsWith("/assets/")) {
    // File names change whenever their content does, so a saved copy is always right.
    event.respondWith(caches.match(event.request).then((hit) => hit ?? fetch(event.request).then((r) => save(event.request, r))));
  } else {
    event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
  }
});

self.addEventListener("push", (event) => {
  const { title, body, url } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, { body, icon: "/icon-192.png", tag: "wicket", renotify: true, data: { url } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((open) => (open[0] ? open[0].focus() : self.clients.openWindow(event.notification.data.url))),
  );
});
