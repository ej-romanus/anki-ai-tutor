// Each build hashes both resources. Leave existing tabs on their current
// version until they close. Never intercept sync, AI, media or other URLs.
const scope = self.registration.scope;
const prefix = "socratic-review:" + scope + ":";
const version = prefix + "__VERSION__";
const page = new URL("index.html", scope).href;
const engines = new URL("js/colpkg.wasm.js", scope).href;
const oniPrefix = new URL("oni/", scope).href;

self.addEventListener("install", event => {
  event.waitUntil(caches.open(version).then(cache => cache.add(new Request(page, { cache: "reload" }))));
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith(prefix) && k !== version).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  url.hash = "";
  const navigation = req.mode === "navigate" && (url.href === scope || url.href === page);
  const isOni = url.href.startsWith(oniPrefix);
  if (!navigation && req.url !== engines && !isOni) return;
  event.respondWith((async () => {
    const cache = await caches.open(version);
    const key = navigation ? page : url.href;
    const hit = await cache.match(key);
    if (hit) return hit;
    const response = await fetch(key, { cache: "reload" });
    if (response.ok && !response.redirected) await cache.put(key, response.clone());
    return response;
  })());
});
