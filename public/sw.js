const CACHE = "money-elite-v14-4";
const ROOT = new URL("./", self.location.href).href;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const response = await fetch(ROOT, { cache: "reload" });
    if (!response.ok) throw new Error("App non disponibile");
    const html = await response.clone().text();
    const assets = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
      .map((match) => new URL(match[1].replaceAll("&amp;", "&"), ROOT))
      .filter((url) => url.origin === self.location.origin && /\.(?:js|css)(?:\?|$)/.test(url.href))
      .map((url) => url.href);
    // Install the HTML and required scripts/styles as a single usable shell.
    await cache.addAll([...new Set([...assets, new URL("money-elite-icon.png", ROOT).href])]);
    await cache.put(ROOT, response);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // Preserve the previous shell's chunks for tabs already open during updates.
    const keys = (await caches.keys()).filter((key) => key.startsWith("money-elite-") && key !== CACHE);
    await Promise.all(keys.slice(0, -1).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = (await cache.match(request)) || (await cache.match(ROOT));
      if (cached) return cached;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try { return await fetch(request, { signal: controller.signal }); }
      finally { clearTimeout(timer); }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = (await cache.match(request)) || (await caches.match(request));
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  })());
});
