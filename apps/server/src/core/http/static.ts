import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";
import type { AppEnv } from "../modules/types.ts";

/**
 * Serve o build do frontend (`dist/public`). As rotas do site são por hash (`#/`, `#/admin`),
 * então só `/` e arquivos reais existem no servidor; o resto é 404.
 */
export function mountStatic(app: Hono<AppEnv>, publicDir: string): void {
  if (!existsSync(join(publicDir, "index.html"))) return;
  const indexHtml = readFileSync(join(publicDir, "index.html"));

  app.get("/", (c) => {
    c.header("Cache-Control", "no-cache");
    return c.body(indexHtml, 200, { "Content-Type": "text/html; charset=utf-8" });
  });

  app.use(
    "/*",
    serveStatic({
      root: publicDir,
      onFound: (path, c) => {
        // arquivos com hash no nome podem ficar em cache por muito tempo
        if (/\/assets\/.+-[A-Za-z0-9_-]{8,}\.\w+$/.test(path)) {
          c.header("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          c.header("Cache-Control", "no-cache");
        }
      },
    }),
  );
}
