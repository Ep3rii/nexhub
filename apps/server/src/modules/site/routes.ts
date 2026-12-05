import { restoreBodySchema, versionNumberParamSchema } from "@nexhub/shared/schemas/site";
import type { Context } from "hono";
import { idParam, readJson, requireSession } from "../../core/http/app.ts";
import { AppError } from "../../core/http/errors.ts";
import type { AppEnv, CoreContext, Router } from "../../core/modules/types.ts";
import { type Actor, createPagesService, type PagesService } from "./pages.service.ts";

/**
 * Rotas `/site/*` do painel (contracts/api.md, "Páginas"). Todas exigem sessão `panel` e ficam
 * sob as faixas de IP (padrões do núcleo). A permissão da rota é conferida pela guarda; o alcance
 * `own`/`all` e as áreas, no serviço (`404` em leitura, `403` auditado em escrita).
 *
 * Nesta parte (T076, mínimo da US5): a lista de versões e a restauração de uma versão como
 * rascunho. As demais rotas de páginas e a pré-visualização entram na T075.
 */

type C = Context<AppEnv>;

function actorOf(c: C): Actor {
  return { user: requireSession(c).user, ip: c.get("ip") };
}

/** `:n` da versão: inteiro positivo; o resto é `404`. */
function versionParam(c: C): number {
  const parsed = versionNumberParamSchema.safeParse(c.req.param("n"));
  if (!parsed.success) throw new AppError("not_found", { message: "Versão não encontrada." });
  return parsed.data;
}

/** Histórico de páginas (FR-021): lista de versões e restauração. */
export function pageVersionRoutes(r: Router, pages: PagesService): void {
  r.get("/site/pages/:id/versions", { access: { resource: "site.pages", action: "view" } }, async (c) =>
    c.json(await pages.versions(actorOf(c), idParam(c, "Página não encontrada."))),
  );

  r.post(
    "/site/pages/:id/versions/:n/restore",
    { access: { resource: "site.pages", action: "edit" } },
    async (c) => {
      const id = idParam(c, "Página não encontrada.");
      const n = versionParam(c);
      const body = await readJson(c, restoreBodySchema);
      return c.json(await pages.restore(actorOf(c), id, n, body.version));
    },
  );
}

/** Rotas do módulo `site` no painel. */
export function siteRoutes(r: Router, ctx: CoreContext): void {
  const pages = createPagesService(ctx);
  pageVersionRoutes(r, pages);
}
