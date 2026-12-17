// Tudela Draws CRM service worker: lets the app install on phones, loads app files
// from the phone, and shows a friendly page when there is no signal.
// Pages and data always come fresh from the server (never stale prices).
const STATIC = "tudela-static-v1";
const OFFLINE = "/offline.html";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(STATIC).then((c) => c.addAll([OFFLINE, "/icon-192.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== STATIC).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Versioned app files never change: phone copy first.
  // ...and so do the card reader files (/tesseract/): after the first scan they load from the phone.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/tesseract/") || url.pathname.startsWith("/zxing/")) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(STATIC).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
    return;
  }

  // Pages: always the network; the offline page if there is no connection.
  if (req.mode === "navigate") {
    e.respondWith(openPage(req).catch(() => caches.match(OFFLINE)));
    return;
  }

  // In-app clicks (Next.js asks for the page data with an "RSC" header): same quiet retry, so a
  // refused click doesn't turn into "This page didn't load properly".
  if (req.headers.get("RSC")) e.respondWith(openPage(req));
});

// The host's free plan sometimes refuses the first request after an update ("Error 1102: Worker
// exceeded resource limits"); the next try works. So try again quietly instead of showing the error.
async function openPage(req) {
  let res = await fetch(req);
  for (const wait of [400, 1200, 2500]) {
    if (res.status < 500 || !(await overLimit(res))) return res;
    await new Promise((r) => setTimeout(r, wait));
    res = await fetch(req);
  }
  return res;
}
async function overLimit(res) {
  try { return /1102|Worker exceeded resource limits|exceeded (?:CPU|resource)/i.test(await res.clone().text()); } catch { return false; }
}

// Notifications (sample approvals and more): the app sends an empty knock; ask it what is new.
self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    let n = { title: "Tudela Draws CRM", body: "You have a new notification.", href: "/alerts" };
    try {
      const res = await fetch("/api/notifications/latest", { credentials: "same-origin", cache: "no-store" });
      if (res.ok && (res.headers.get("content-type") || "").includes("json")) n = { ...n, ...(await res.json()) };
    } catch {}
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    wins.forEach((w) => w.postMessage({ type: "notification" }));
    await self.registration.showNotification(n.title, { body: n.body, icon: "/icon-192.png", badge: "/icon-192.png", tag: n.href, renotify: true, data: { href: n.href } });
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const href = (e.notification.data && e.notification.data.href) || "/alerts";
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = wins.find((w) => "focus" in w);
    if (open) { await open.focus(); if ("navigate" in open) return open.navigate(href); }
    return self.clients.openWindow(href);
  })());
});
