// Service worker: keeps the app on the phone (no re-downloads) and shows Android notifications.
// CACHE is filled in by the build: "wisp-<version>-<build>". Any change to the app gives a new name, so phones
// pick up the update on their next open without anyone bumping a number by hand.
const CACHE = "__CACHE__";
const SHELL = ["/", "/app.js"];
const STATIC = ["/manifest.webmanifest", "/icon.svg", "/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    (async () => {
      const c = await caches.open(CACHE);
      await c.addAll(SHELL);
      // The icons and manifest never change: reuse the copy already on the phone instead of downloading them
      // again. (If you ever change one of them, rename the file.)
      for (const u of STATIC) {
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
      for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/") || u.pathname === "/ws") return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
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
    Promise.all([
      // If the app is open but resting (Ultra saver), wake it to fetch the message.
      self.clients.matchAll({ type: "window" }).then((ws) => ws.forEach((c) => c.postMessage({ wake: 1 }))),
      self.registration.showNotification(d.f || "New message", {
        body: d.b || "",
        tag: (d.r ? "r" : "c") + (d.i ?? ""),
        renotify: true,
        icon: "/icon-192.png",
        data: { i: d.r ? null : d.i }, // a friend request opens the chat list, a message opens its chat
      }),
    ]),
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
