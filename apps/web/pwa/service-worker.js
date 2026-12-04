// Service worker do site público (US6, T107a; Constituição VII). Gerado no build por
// apps/web/pwa/plugin.ts, que troca a lista e a versão abaixo.
//
// - Pré-cache só do "casco" público (JS/CSS que o site público carrega e os ícones). O painel
//   (#/admin) é um chunk separado e nunca entra aqui.
// - A API (/api/*) nunca passa pelo cache.
// - Navegação: rede primeiro; sem rede, a página inicial guardada na instalação.

const VERSION = "__NEXHUB_SW_VERSION__";
const PRECACHE = /* __NEXHUB_PRECACHE__ */ [];
const CACHE = `nexhub-shell-${VERSION}`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll([...PRECACHE, "/"]);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        // "mi-shell-": prefixo das versões anteriores à troca de nome; apaga o cache órfão.
        if ((key.startsWith("nexhub-shell-") || key.startsWith("mi-shell-")) && key !== CACHE)
          await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // dados nunca vêm do cache

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => (await caches.match("/", { cacheName: CACHE })) ?? Response.error()),
    );
    return;
  }
  if (PRECACHE.includes(url.pathname)) {
    event.respondWith(caches.match(request, { cacheName: CACHE }).then((hit) => hit ?? fetch(request)));
  }
});
