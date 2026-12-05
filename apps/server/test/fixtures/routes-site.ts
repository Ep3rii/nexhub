import type { CoreContext } from "../../src/core/modules/types.ts";
import { siteInternals } from "../../src/modules/site/index.ts";
import { SEED_HOME_SLUG } from "../../src/modules/site/migrations/002.ts";
import type { RouteFixtures } from "./routes.ts";

/** Página inicial da semente (publicada, versão 1), usada pelas rotas de histórico. */
function seedHome(ctx: CoreContext) {
  const home = siteInternals(ctx).repo.pageBySlug(SEED_HOME_SLUG);
  if (!home) throw new Error("fixture: página inicial da semente ausente");
  return home;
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
  // site público (T104; fixtures da T098): públicas, fora das faixas de IP
  "GET /public/chrome": { expect: 200 },
  "GET /public/pages/home": { expect: 200 },
  "GET /public/pages/:slug": { params: { slug: SEED_HOME_SLUG }, expect: 200 },
} satisfies RouteFixtures;
