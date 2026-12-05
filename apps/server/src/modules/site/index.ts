import { type ThemeDoc, themeDocSchema } from "@nexhub/shared/site/theme";
import type { CoreContext, ServerModule } from "../../core/modules/types.ts";
import type { SessionService, SiteService } from "../service-contracts.ts";
import { createSiteContent, type ImageInfo, type SiteContent } from "./content.ts";
import { createEditSessions, type EditSessions, editSessionJobs } from "./edit-sessions.ts";
import { m001 } from "./migrations/001.ts";
import { m002 } from "./migrations/002.ts";
import { createSiteRepo, type SiteRepo } from "./repo.ts";
import { siteRoutes } from "./routes.ts";
import { createStylesheets, type Stylesheets } from "./stylesheets.ts";

/** Peças internas do módulo, uma por contexto (repositório, conteúdo e folhas geradas). */
export interface SiteInternals {
  repo: SiteRepo;
  content: SiteContent;
  /** Folhas `/site-css/*` (research R4), com o cache LRU do contexto. */
  stylesheets: Stylesheets;
  /** Sessões de edição do salvamento automático (T071, research R25). */
  editSessions: EditSessions;
}

const internals = new WeakMap<CoreContext, SiteInternals>();

/**
 * Repositório e conteúdo do `site` para o contexto. Um único `SiteContent` por contexto: os
 * validadores registrados por outros módulos (`SiteService.registerBlockValidator`) valem para
 * toda gravação e publicação feitas pelos serviços do próprio `site`.
 */
export function siteInternals(ctx: CoreContext): SiteInternals {
  let s = internals.get(ctx);
  if (s) return s;
  const repo = createSiteRepo(
    () => ctx.db.get(),
    (sql) => ctx.db.prepare(sql),
  );
  const content = createSiteContent({
    log: ctx.logger,
    publishedTheme: () => publishedTheme(repo),
    imageExists: (id) =>
      Number.isSafeInteger(id) &&
      id > 0 &&
      ctx.db.prepare("SELECT 1 AS x FROM site_images WHERE id = ?").get(id) !== undefined,
  });
  const stylesheets = createStylesheets({
    repo,
    content,
    log: ctx.logger,
    image: (id) => imageInfo(ctx, id),
  });
  const editSessions = createEditSessions({
    db: () => ctx.db.get(),
    prepare: (sql) => ctx.db.prepare(sql),
    clock: ctx.clock,
    audit: ctx.audit,
  });
  s = { repo, content, stylesheets, editSessions };
  internals.set(ctx, s);
  return s;
}

/** Imagem de `site_images` pelo id (resolução do `src` nas folhas geradas). */
function imageInfo(ctx: CoreContext, id: number): ImageInfo | null {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const row = ctx.db.prepare("SELECT sha256, ext, width, height FROM site_images WHERE id = ?").get(id) as
    | ImageInfo
    | undefined;
  return row ?? null;
}

/** Tema publicado; ilegível ou ausente → `null` (o conteúdo usa a semente). */
function publishedTheme(repo: SiteRepo): ThemeDoc | null {
  const row = repo.liveGlobal("theme");
  if (!row) return null;
  try {
    const parsed = themeDocSchema.safeParse(JSON.parse(row.doc));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Módulo `site` (fase 002; data-model.md, "Permissões"): páginas, menu, cabeçalho, rodapé, tema,
 * seções salvas e modelos. Os `defaultGrants` valem só no primeiro registro do recurso; o Editor
 * recebe `delete: all` nas páginas (P12, FR-034). As folhas geradas `/site-css/*` são um
 * `publicFiles` `generated` (T041); o job `site.edit_sessions.prune` é da T071; rotas e imagens
 * entram nas tarefas seguintes (T073–T075).
 */
export function createSiteModule(): ServerModule {
  return {
    name: "site",
    migrations: [m001, m002],
    resources: [
      {
        id: "site.pages",
        label: "Páginas do site",
        actions: ["view", "create", "edit", "delete", "publish"],
        ownable: true,
        areaScoped: true,
        defaultGrants: {
          editor: [
            { action: "view", scope: "all" },
            { action: "create", scope: "all" },
            { action: "edit", scope: "all" },
            { action: "publish", scope: "all" },
            { action: "delete", scope: "all" },
          ],
          author: [
            { action: "view", scope: "all" },
            { action: "create", scope: "all" },
            { action: "edit", scope: "own" },
          ],
        },
      },
      {
        id: "site.navigation",
        label: "Menu do site",
        actions: ["view", "edit", "publish"],
        ownable: false,
        areaScoped: false,
        defaultGrants: {
          editor: [
            { action: "view", scope: "all" },
            { action: "edit", scope: "all" },
            { action: "publish", scope: "all" },
          ],
        },
      },
      {
        id: "site.layout",
        label: "Cabeçalho, rodapé, tema, modelos e seções compartilhadas",
        actions: ["view", "edit", "publish"],
        ownable: false,
        areaScoped: false,
        defaultGrants: {
          editor: [
            { action: "view", scope: "all" },
            { action: "edit", scope: "all" },
            { action: "publish", scope: "all" },
          ],
        },
      },
    ],
    services: (ctx): SiteService => {
      const { content } = siteInternals(ctx);
      return {
        registerBlockValidator: (type, fn) => content.registerBlockValidator(type, fn),
      };
    },
    // FR-023b da 001: área com páginas não pode ser excluída.
    providers: (ctx) => ({
      areaUsage: [{ countItemsInArea: async (areaId) => siteInternals(ctx).repo.countPagesInArea(areaId) }],
    }),
    // Rotas do painel (/site/*); T076: histórico de páginas
    routes: (r, ctx) => siteRoutes(r, ctx),
    // Sessões de edição vencidas e antigas (T071, research R25).
    jobs: (ctx) => editSessionJobs(ctx, () => siteInternals(ctx).editSessions),
    // Folhas de estilo geradas fora de /api, com cache longo (research R4).
    publicFiles: (ctx) => [siteInternals(ctx).stylesheets.mount()],
    onBoot(ctx) {
      // Demanda de login no site (research R15): existe página publicada "somente com login".
      const { repo } = siteInternals(ctx);
      ctx.service<SessionService>("auth").registerPublicLoginDemand(() => repo.hasLoginOnlyLivePage());
    },
  };
}

export const siteModule: ServerModule = createSiteModule();
