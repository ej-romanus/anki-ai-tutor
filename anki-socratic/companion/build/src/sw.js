// Each build hashes the page and its files. Leave existing tabs on their current
// version until they close. Never intercept sync, AI, media or other URLs.
//
// The page (index.html) is small and changes every build. Its scripts live in
// assets/ under content-hashed names, so they never change once written: a new
// version copies the ones it shares with the last build out of the old cache
// and downloads only the ones that are new.
const scope = self.registration.scope;
const prefix = "socratic-review:" + scope + ":";
const version = prefix + "__VERSION__";
const page = new URL("index.html", scope).href;
const engines = new URL("js/colpkg.wasm.js", scope).href;
const oniPrefix = new URL("oni/", scope).href;
const assetPrefix = new URL("assets/", scope).href;
const assets = "__ASSETS__".map(rel => new URL(rel, scope).href);

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(version);
    await cache.add(new Request(page, { cache: "reload" }));
    // An older version's cache may already hold a file: hashed names mean same bytes.
    await Promise.all(assets.map(async url => {
      const old = await caches.match(url);
      if (old) return cache.put(url, old);
      return cache.add(new Request(url, { cache: "reload" }));
    }));
  })());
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
  const cached = url.href.startsWith(oniPrefix) || url.href.startsWith(assetPrefix);
  if (!navigation && req.url !== engines && !cached) return;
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
