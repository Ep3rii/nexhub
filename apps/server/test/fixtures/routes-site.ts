import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CoreContext } from "../../src/core/modules/types.ts";
import { storeImage } from "../../src/modules/site/images/store.ts";
import { siteInternals } from "../../src/modules/site/index.ts";
import { SEED_HOME_SLUG } from "../../src/modules/site/migrations/002.ts";
import type { RouteFixtures } from "./routes.ts";

/** Página inicial da semente (publicada, versão 1), usada pelas rotas de histórico. */
function seedHome(ctx: CoreContext) {
  const home = siteInternals(ctx).repo.pageBySlug(SEED_HOME_SLUG);
  if (!home) throw new Error("fixture: página inicial da semente ausente");
  return home;
}

const IMAGES = resolve(fileURLToPath(import.meta.url), "../images");

/** Imagem sem referência (envio da fixture `base.png`); o mesmo conteúdo devolve a mesma linha. */
async function storedImage(ctx: CoreContext): Promise<{ id: number; version: number }> {
  const { image } = await storeImage(
    {
      db: () => ctx.db.get(),
      dataDir: ctx.config.dataDir,
      maxBytes: ctx.config.imageMaxBytes,
      clock: ctx.clock,
    },
    [new Uint8Array(readFileSync(join(IMAGES, "base.png")))],
    null,
  );
  return { id: image.id, version: image.version };
}

/** `version` atual da imagem mais recente (lida depois do `setup`). */
function latestImageVersion(ctx: CoreContext): number {
  const row = ctx.db.prepare("SELECT version FROM site_images ORDER BY id DESC LIMIT 1").get() as
    | { version: number }
    | undefined;
  return row?.version ?? 1;
}

/**
 * Fixtures das rotas do módulo `site` para a varredura de autorização (T044; research.md,
 * "Fixtures"; quickstart, cenário 8). Cada história registra aqui as rotas que cria: páginas e
 * revisão (T057), site público (T098), menu, cabeçalho e rodapé (T112), versões dos globais
 * (T137), tema, seções salvas e modelos (T155). A varredura passa por anônimo, sessão `site`, sem
 * permissão, com permissão e perfil restrito a área; as respostas que listam documentos não podem
 * trazer id nem título de página fora da área nem de seção pessoal de outra pessoa.
 * Documentos válidos para os corpos vêm de `../helpers/site-docs.ts`.
 */
export const SITE_ROUTE_FIXTURES = {
  // histórico de páginas (T076, mínimo da US5)
  "GET /site/pages/:id/versions": {
    expect: 200,
    setup: (ctx) => ({ id: String(seedHome(ctx).id) }),
  },
  "POST /site/pages/:id/versions/:n/restore": {
    params: { n: "1" },
    body: (ctx: CoreContext) => ({ version: seedHome(ctx).version }),
    expect: 200,
    setup: (ctx) => ({ id: String(seedHome(ctx).id) }),
  },
  // imagens (T074): o corpo JSON da varredura não é imagem → `400 unsupported_type` (o envio
  // real, com os bytes, fica em test/media-access.test.ts)
  "POST /site/images": { body: {}, expect: 400 },
  "GET /site/images": { expect: 200 },
  "GET /site/images/:id": {
    expect: 200,
    setup: async (ctx) => ({ id: String((await storedImage(ctx)).id) }),
  },
  "PATCH /site/images/:id": {
    body: (ctx: CoreContext) => ({
      altDefault: `Texto ${latestImageVersion(ctx)}`,
      version: latestImageVersion(ctx),
    }),
    expect: 200,
    setup: async (ctx) => ({ id: String((await storedImage(ctx)).id) }),
  },
  // sem referência: apagada a cada chamada e reenviada pelo `setup` da seguinte (versão 1)
  "DELETE /site/images/:id": {
    query: { version: "1" },
    expect: 204,
    setup: async (ctx) => ({ id: String((await storedImage(ctx)).id) }),
  },
} satisfies RouteFixtures;
