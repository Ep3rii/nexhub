// Service worker do site público (US6, T107a, T109; Constituição VII; research R16). Gerado no
// build por apps/web/pwa/plugin.ts, que troca a versão, a lista do pré-cache e os prefixos
// ignorados abaixo.
//
// - Pré-cache só do "casco" público (JS/CSS que o site público carrega e os ícones). O painel
//   (#/admin) e o construtor são chunks separados e nunca entram aqui.
// - Dados, imagens e folhas geradas (/api/, /media/, /site-css/) nunca passam pelo service
//   worker: nem cache, nem respondWith. Conteúdo de página nunca vai para o Cache Storage.
// - Navegação: rede primeiro; sem rede, o index.html guardado na instalação, com o cabeçalho
//   CSP guardado junto (o mesmo nonce do HTML), para os scripts do casco rodarem offline.

const VERSION = "__NEXHUB_SW_VERSION__";
const PRECACHE = /* __NEXHUB_PRECACHE__ */ [];
const BYPASS = /* __NEXHUB_BYPASS__ */ [];
const CACHE = `nexhub-shell-${VERSION}`;
/** Chave do casco offline: a resposta de `/` inteira (corpo e cabeçalhos). */
const SHELL = "/";

const bypassed = (pathname) => BYPASS.some((prefix) => pathname.startsWith(prefix));

/** Busca o `index.html` sem cache HTTP e só aceita a resposta com a CSP (senão, sem fallback). */
async function fetchShell() {
  const res = await fetch(SHELL, { cache: "no-store", credentials: "omit", redirect: "error" });
  if (!res.ok || !res.headers.get("Content-Security-Policy")) {
    throw new Error("casco offline sem 200 ou sem cabeçalho CSP");
  }
  return res;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(PRECACHE);
      await cache.put(SHELL, await fetchShell());
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // o Cache Storage da origem guarda só o casco atual
      for (const key of await caches.keys()) {
        if (key !== CACHE) await caches.delete(key);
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
  if (bypassed(url.pathname)) return; // /api/, /media/ e /site-css/: sempre a rede, sem cache

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => (await caches.match(SHELL, { cacheName: CACHE })) ?? Response.error()),
    );
    return;
  }
  if (PRECACHE.includes(url.pathname)) {
    event.respondWith(caches.match(request, { cacheName: CACHE }).then((hit) => hit ?? fetch(request)));
  }
});
