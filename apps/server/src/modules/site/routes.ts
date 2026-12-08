import {
  globalDraftSchema,
  globalPublishSchema,
  pageCreateSchema,
  pageDraftSchema,
  pageListQuerySchema,
  pageOptionsQuerySchema,
  pagePublishSchema,
  pageReturnSchema,
  pageSetHomeSchema,
  pageSubmitSchema,
  pageUnpublishSchema,
  previewSchema,
  restoreBodySchema,
  slugAvailableQuerySchema,
  versionNumberParamSchema,
  versionQuerySchema,
} from "@nexhub/shared/schemas/site";
import type { Context } from "hono";
import { idParam, readJson, requireSession } from "../../core/http/app.ts";
import { AppError } from "../../core/http/errors.ts";
import type { AppEnv, CoreContext, Router } from "../../core/modules/types.ts";
import {
  createGlobalsService,
  GLOBAL_RESOURCES,
  type GlobalsService,
  SUPPORTED_GLOBALS,
} from "./globals.service.ts";
import { type Actor, createPagesService, type PagesService } from "./pages.service.ts";

/**
 * Rotas `/site/*` do painel (contracts/api.md, "Páginas"). Todas exigem sessão `panel` e ficam
 * sob as faixas de IP (padrões do núcleo). A permissão da rota é conferida pela guarda; o alcance
 * `own`/`all` e as áreas, no serviço (`404` em leitura, `403` auditado em escrita).
 *
 * - T075: páginas (lista, contador da revisão, criar, ler, salvar, enviar, devolver, publicar,
 *   despublicar, trocar a inicial, excluir, referências), endereço livre, opções de área e de
 *   página e a pré-visualização (`POST /site/preview`, alvo `page`).
 * - T076 (mínimo da US5): a lista de versões e a restauração de uma versão como rascunho. A
 *   leitura da versão n entra na T139 (US5).
 * - T115: ler, salvar e publicar os globais; por enquanto só o menu (`nav`).
 */

type C = Context<AppEnv>;

/**
 * Limite do corpo na gravação de documento e na pré-visualização (contracts/api.md, "Limite de
 * corpo"): 1,25 MiB, para o documento de até 1 MiB (FR-012) caber com o resto do corpo.
 */
export const DOC_BODY_LIMIT_BYTES = 1.25 * 1024 * 1024;

const PAGE_NOT_FOUND = "Página não encontrada.";

function actorOf(c: C): Actor {
  return { user: requireSession(c).user, ip: c.get("ip") };
}

/** `:n` da versão: inteiro positivo; o resto é `404`. */
function versionParam(c: C): number {
  const parsed = versionNumberParamSchema.safeParse(c.req.param("n"));
  if (!parsed.success) throw new AppError("not_found", { message: "Versão não encontrada." });
  return parsed.data;
}

/** Páginas (contracts/api.md, "Páginas"), sem o histórico. */
export function pageRoutes(r: Router, pages: PagesService): void {
  const view = { access: { resource: "site.pages", action: "view" } } as const;

  r.get("/site/pages", view, async (c) =>
    c.json(await pages.list(actorOf(c), pageListQuerySchema.parse(c.req.query()))),
  );

  // antes de `/site/pages/:id`: o caminho fixo não pode cair no parâmetro
  r.get("/site/pages/review-count", view, async (c) => c.json(await pages.reviewCount(actorOf(c))));

  r.post("/site/pages", { access: { resource: "site.pages", action: "create" } }, async (c) => {
    const body = await readJson(c, pageCreateSchema);
    return c.json(await pages.create(actorOf(c), body), 201);
  });

  r.get("/site/pages/:id", view, async (c) =>
    c.json(await pages.get(actorOf(c), idParam(c, PAGE_NOT_FOUND))),
  );

  r.delete("/site/pages/:id", { access: { resource: "site.pages", action: "delete" } }, async (c) => {
    const id = idParam(c, PAGE_NOT_FOUND);
    const { version } = versionQuerySchema.parse(c.req.query());
    await pages.delete(actorOf(c), id, version);
    return c.body(null, 204);
  });

  r.put(
    "/site/pages/:id/draft",
    { access: { resource: "site.pages", action: "edit" }, bodyLimitBytes: DOC_BODY_LIMIT_BYTES },
    async (c) => {
      const id = idParam(c, PAGE_NOT_FOUND);
      const body = await readJson(c, pageDraftSchema);
      return c.json(await pages.saveDraft(actorOf(c), id, body));
    },
  );

  r.post("/site/pages/:id/submit", { access: { resource: "site.pages", action: "edit" } }, async (c) => {
    const id = idParam(c, PAGE_NOT_FOUND);
    const body = await readJson(c, pageSubmitSchema);
    return c.json(await pages.submit(actorOf(c), id, body.version));
  });

  r.post("/site/pages/:id/return", { access: { resource: "site.pages", action: "publish" } }, async (c) => {
    const id = idParam(c, PAGE_NOT_FOUND);
    const body = await readJson(c, pageReturnSchema);
    return c.json(await pages.return(actorOf(c), id, body.comment, body.version));
  });

  r.post("/site/pages/:id/publish", { access: { resource: "site.pages", action: "publish" } }, async (c) => {
    const id = idParam(c, PAGE_NOT_FOUND);
    const body = await readJson(c, pagePublishSchema);
    return c.json(await pages.publish(actorOf(c), id, body));
  });

  r.post(
    "/site/pages/:id/unpublish",
    { access: { resource: "site.pages", action: "publish" } },
    async (c) => {
      const id = idParam(c, PAGE_NOT_FOUND);
      const body = await readJson(c, pageUnpublishSchema);
      return c.json(await pages.unpublish(actorOf(c), id, body.version));
    },
  );

  r.post("/site/pages/:id/home", { access: { resource: "site.pages", action: "publish" } }, async (c) => {
    const id = idParam(c, PAGE_NOT_FOUND);
    const body = await readJson(c, pageSetHomeSchema);
    return c.json(await pages.setHome(actorOf(c), id, body.version));
  });

  r.get("/site/pages/:id/refs", view, async (c) =>
    c.json(await pages.refs(actorOf(c), idParam(c, PAGE_NOT_FOUND))),
  );

  // o formato do endereço é conferido pelo serviço (`reason: "format"`), não pelo esquema
  r.get("/site/slug-available", view, (c) => {
    const q = slugAvailableQuerySchema.parse(c.req.query());
    return c.json(pages.slugAvailable(q.slug, q.exceptId));
  });

  r.get("/site/area-options", view, async (c) => c.json(await pages.areaOptions(actorOf(c))));

  r.get("/site/page-options", view, async (c) => {
    const q = pageOptionsQuerySchema.parse(c.req.query());
    return c.json(await pages.pageOptions(actorOf(c), q.q));
  });
}

/** Histórico de páginas (FR-021): lista de versões e restauração. */
export function pageVersionRoutes(r: Router, pages: PagesService): void {
  r.get("/site/pages/:id/versions", { access: { resource: "site.pages", action: "view" } }, async (c) =>
    c.json(await pages.versions(actorOf(c), idParam(c, PAGE_NOT_FOUND))),
  );

  r.post(
    "/site/pages/:id/versions/:n/restore",
    { access: { resource: "site.pages", action: "edit" } },
    async (c) => {
      const id = idParam(c, PAGE_NOT_FOUND);
      const n = versionParam(c);
      const body = await readJson(c, restoreBodySchema);
      return c.json(await pages.restore(actorOf(c), id, n, body.version));
    },
  );
}

/**
 * `/site/globals/:key` (contracts/api.md, "Menu, cabeçalho, rodapé e tema"). Um caminho fixo por
 * chave atendida, porque o recurso de permissão depende da chave e a guarda o lê da rota. Chave
 * desconhecida ou ainda não atendida cai no `404` comum da API.
 */
export function globalRoutes(r: Router, globals: GlobalsService): void {
  for (const key of SUPPORTED_GLOBALS) {
    const resource = GLOBAL_RESOURCES[key];

    r.get(`/site/globals/${key}`, { access: { resource, action: "view" } }, async (c) =>
      c.json(await globals.get(key)),
    );

    r.put(
      `/site/globals/${key}/draft`,
      { access: { resource, action: "edit" }, bodyLimitBytes: DOC_BODY_LIMIT_BYTES },
      async (c) => c.json(await globals.saveDraft(actorOf(c), key, await readJson(c, globalDraftSchema))),
    );

    r.post(`/site/globals/${key}/publish`, { access: { resource, action: "publish" } }, async (c) =>
      c.json(await globals.publish(actorOf(c), key, await readJson(c, globalPublishSchema))),
    );
  }
}

/**
 * `POST /site/preview` (FR-018): `{ authenticated: true }` na rota e a permissão no serviço
 * (`ctx.authz.check`, que audita a recusa com a ação certa). Não grava nada.
 *
 * Nesta etapa só o alvo `page` (documento `page` ou `section`); `header` e `footer` entram na
 * T115 (US3) e `theme` na US7. Até lá, esses alvos conferem a permissão do recurso deles
 * (`site.layout: view`) e respondem `400 validation` no campo `target`.
 */
export function previewRoutes(r: Router, ctx: CoreContext, pages: PagesService): void {
  r.post(
    "/site/preview",
    { access: { authenticated: true }, bodyLimitBytes: DOC_BODY_LIMIT_BYTES },
    async (c) => {
      const session = requireSession(c);
      const ip = c.get("ip");
      const body = await readJson(c, previewSchema);
      if (body.target !== "page") {
        await ctx.authz.check(session, "site.layout", "view", ip);
        throw new AppError("validation", {
          fields: { target: "A pré-visualização deste alvo ainda não está disponível." },
        });
      }
      return c.json(
        await pages.previewPage(
          { user: session.user, ip, session },
          { doc: body.doc, globals: body.globals, as: body.as },
        ),
      );
    },
  );
}

/** Rotas do módulo `site` no painel. */
export function siteRoutes(r: Router, ctx: CoreContext): void {
  const pages = createPagesService(ctx);
  pageRoutes(r, pages);
  pageVersionRoutes(r, pages);
  globalRoutes(r, createGlobalsService(ctx));
  previewRoutes(r, ctx, pages);
}
