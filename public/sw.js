/* 好在有食光 service worker: shows Web Push notifications for merchant devices.
 * It does no offline caching, so pages always load fresh from the server. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : "" }; }
  const title = typeof data.title === "string" && data.title ? data.title : "好在有食光｜新通知";
  const url = typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/merchant/orders";
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof data.body === "string" ? data.body : "",
    // renotify requires a non-empty tag.
    tag: typeof data.tag === "string" && data.tag ? data.tag : "haoshiguang",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    renotify: true,
    requireInteraction: true,
    data: { url },
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/merchant/orders", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.location.origin + "/merchant") && "focus" in client) {
        await client.focus();
        if ("navigate" in client) await client.navigate(target).catch(() => {});
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
