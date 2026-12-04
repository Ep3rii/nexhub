import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Context, Hono } from "hono";
import type { AppEnv } from "../modules/types.ts";

/**
 * Marcador que o build do Vite (`html.cspNonce` em apps/web/vite.config.ts) grava no
 * `index.html`; trocado a cada resposta pelo nonce da CSP desta requisição.
 */
export const CSP_NONCE_PLACEHOLDER = "__NEXHUB_CSP_NONCE__";

/**
 * Serve o build do frontend (`dist/public`). As rotas do site são por hash (`#/`, `#/admin`),
 * então só `/` e arquivos reais existem no servidor; o resto é 404.
 */
export function mountStatic(app: Hono<AppEnv>, publicDir: string): void {
  if (!existsSync(join(publicDir, "index.html"))) return;
  const template = readFileSync(join(publicDir, "index.html"), "utf8");

  // O index.html leva o nonce desta resposta (o mesmo do cabeçalho CSP), então nunca é
  // reaproveitado de cache: um nonce velho não bateria com a CSP da resposta nova.
  const serveIndex = (c: Context<AppEnv>) => {
    const nonce = c.get("secureHeadersNonce") ?? "";
    c.header("Cache-Control", "no-store");
    return c.body(template.replaceAll(CSP_NONCE_PLACEHOLDER, nonce), 200, {
      "Content-Type": "text/html; charset=utf-8",
    });
  };
  app.get("/", serveIndex);
  app.get("/index.html", serveIndex);

  // Cache decidido pela URL depois da resposta pronta (o `onFound` do serveStatic roda tarde
  // demais: os cabeçalhos que ele define não chegam à resposta).
  app.use("/*", async (c, next) => {
    await next();
    if (c.req.method !== "GET" || !c.res.ok || c.res.headers.has("Cache-Control")) return;
    // arquivos com hash no nome podem ficar em cache por muito tempo
    const immutable = /^\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.\w+$/.test(c.req.path);
    c.header("Cache-Control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
  });
  app.use("/*", serveStatic({ root: publicDir }));
}
