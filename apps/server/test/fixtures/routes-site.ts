import type { AuthUser, CoreContext } from "../../src/core/modules/types.ts";
import { siteInternals } from "../../src/modules/site/index.ts";
import { SEED_HOME_SLUG } from "../../src/modules/site/migrations/002.ts";
import { pageDoc } from "../helpers/site-docs.ts";
import type { RouteFixtures } from "./routes.ts";

/** Página inicial da semente (publicada, versão 1), usada pelas rotas de histórico. */
function seedHome(ctx: CoreContext) {
  const home = siteInternals(ctx).repo.pageBySlug(SEED_HOME_SLUG);
  if (!home) throw new Error("fixture: página inicial da semente ausente");
  return home;
}

/** Contador dos endereços criados pelas fixtures (único dentro de cada app de teste). */
let seq = 0;
const nextSlug = (prefix: string) => `${prefix}-${++seq}`;

/** Última página criada pelo `setup` (o corpo é lido depois dele, com a `version` atual). */
let lastPage = { id: 0, version: 1, draftRev: 1 };

/**
 * Página nova, fora de qualquer área, dona = quem chama (cada chamada da varredura ganha a sua,
 * para que publicar, despublicar, trocar a inicial e excluir possam se repetir no mesmo app).
 * `published`: publicada (versão 1 no ar); `pending`: enviada para revisão.
 */
function freshPage(
  ctx: CoreContext,
  actor: AuthUser,
  state: "draft" | "published" | "pending" = "draft",
): Record<string, string> {
  const { repo } = siteInternals(ctx);
  const now = ctx.clock().toISOString();
  const id = repo.insertPage(
    {
      slug: nextSlug("varredura"),
      ownerId: actor.id,
      areaId: null,
      title: "Página da varredura",
      loginOnly: false,
      doc: JSON.stringify(pageDoc()),
      createdFromTemplate: null,
    },
    actor.id,
    now,
    [],
  );
  let version = 1;
  if (state === "published") {
    const r = repo.publishPage(id, { version, draftRev: 1 }, actor.id, now, []);
    if (!r.ok) throw new Error(`fixture: publicação da página falhou (${r.reason})`);
    version += 1;
  } else if (state === "pending") {
    if (!repo.submitPage(id, version, actor.id, now)) throw new Error("fixture: envio da página falhou");
    version += 1;
  }
  lastPage = { id, version, draftRev: 1 };
  return { id: String(id) };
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
  // páginas e revisão (T057, T075). A página da fixture fica fora de qualquer área: o perfil
  // restrito a área recebe `404` (leitura e escrita sem `view`) ou `403` (escrita auditada)
  "GET /site/pages": { expect: 200 },
  "GET /site/pages/review-count": { expect: 200 },
  // perfil restrito a área precisa informar uma das suas áreas → `400`
  "POST /site/pages": {
    body: () => ({ title: "Página nova", slug: nextSlug("nova") }),
    expect: 201,
    expectAreaRestricted: 400,
  },
  "GET /site/pages/:id": { expect: 200, setup: (ctx, actor) => freshPage(ctx, actor) },
  "DELETE /site/pages/:id": {
    query: { version: "1" },
    expect: 204,
    setup: (ctx, actor) => freshPage(ctx, actor),
  },
  "PUT /site/pages/:id/draft": {
    body: () => ({
      title: "Página da varredura",
      loginOnly: false,
      doc: pageDoc(),
      version: lastPage.version,
    }),
    expect: 200,
    setup: (ctx, actor) => freshPage(ctx, actor),
  },
  "POST /site/pages/:id/submit": {
    body: () => ({ version: lastPage.version }),
    expect: 200,
    setup: (ctx, actor) => freshPage(ctx, actor),
  },
  "POST /site/pages/:id/return": {
    body: () => ({ comment: "Revise o título, por favor.", version: lastPage.version }),
    expect: 200,
    setup: (ctx, actor) => freshPage(ctx, actor, "pending"),
  },
  "POST /site/pages/:id/publish": {
    body: () => ({ version: lastPage.version, draftRev: lastPage.draftRev }),
    expect: 200,
    setup: (ctx, actor) => freshPage(ctx, actor),
  },
  "POST /site/pages/:id/unpublish": {
    body: () => ({ version: lastPage.version }),
    expect: 200,
    setup: (ctx, actor) => freshPage(ctx, actor, "published"),
  },
  // exige `publish` também na inicial atual (a da semente, ou a da chamada anterior)
  "POST /site/pages/:id/home": {
    body: () => ({ version: lastPage.version }),
    expect: 200,
    setup: (ctx, actor) => freshPage(ctx, actor, "published"),
  },
  "GET /site/pages/:id/refs": { expect: 200, setup: (ctx, actor) => freshPage(ctx, actor) },
  "GET /site/slug-available": { query: { slug: "endereco-livre" }, expect: 200 },
  "GET /site/area-options": { expect: 200 },
  "GET /site/page-options": { query: { q: "início" }, expect: 200 },
  // `{ authenticated: true }` + `site.pages: view` conferida no serviço (auditada)
  "POST /site/preview": {
    body: () => ({ target: "page", doc: pageDoc(), globals: "live" }),
    expect: 200,
    expectNoGrants: 403,
  },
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
} satisfies RouteFixtures;
