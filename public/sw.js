// Service worker: keeps the app itself on the phone (no re-downloads) and shows Android notifications.
// Bump VERSION whenever you change files in /public, so phones pick up the new app.
const VERSION = "wisp-51";
const SHELL = ["/", "/app.js", "/manifest.webmanifest", "/icon.svg", "/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    (async () => {
      const c = await caches.open(VERSION);
      await c.addAll(["/", "/app.js"]);
      // The icons and manifest never change: reuse the copy already on the phone instead of downloading it again.
      // (If you ever change one of them, rename the file.)
      for (const u of SHELL.slice(2)) {
        const old = await caches.match(u);
        await (old ? c.put(u, old) : c.add(u));
      }
    })(),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/") || u.pathname === "/ws") return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(VERSION);
      const hit = await cache.match(e.request.mode === "navigate" ? "/" : e.request, { ignoreSearch: true });
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) cache.put(e.request, r.clone());
      return r;
    })(),
  );
});

self.addEventListener("push", (e) => {
  let d = {};
  try {
    d = e.data.json();
  } catch {}
  e.waitUntil(
    (async () => {
      // If the app is open but resting (Ultra saver), wake it to fetch the message.
      for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage({ wake: 1 });
    })(),
  );
  e.waitUntil(
    self.registration.showNotification(d.f || "New message", {
      body: d.b || "",
      tag: (d.r ? "r" : "c") + (d.i ?? ""),
      renotify: true,
      icon: "/icon-192.png",
      data: { i: d.r ? null : d.i }, // a friend request opens the chat list, a message opens its chat
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const i = e.notification.data?.i;
  e.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) {
        await w.focus();
        w.postMessage({ open: i });
        return;
      }
      await self.clients.openWindow(i != null ? "/#c" + i : "/");
    })(),
  );
});
