import type { Doc } from "@nexhub/shared/site/doc";
import { docLinks } from "@nexhub/shared/site/doc";
import {
  type NavDoc,
  type NavItemPublic,
  navDocSchema,
  navPageIds,
  toPublicNav,
} from "@nexhub/shared/site/nav";
import { isSlugFormat } from "@nexhub/shared/site/slug";
import type { Context } from "hono";
import { AppError } from "../../core/http/errors.ts";
import type { AppEnv, CoreContext, Router, SessionInfo } from "../../core/modules/types.ts";
import type { SessionService } from "../service-contracts.ts";
import type { ImageInfo, ResolveDeps } from "./content.ts";
import { siteInternals } from "./index.ts";
import type { GlobalVersionRow, LivePageRow } from "./repo.ts";

/**
 * Rotas públicas do site (contracts/api.md, "Site público"; T104):
 *
 * - `GET /public/chrome`: menu, cabeçalho, rodapé e endereços das folhas, das versões
 *   **publicadas**, mais `loginAvailable` e `session`;
 * - `GET /public/pages/home` e `GET /public/pages/:slug`: a versão publicada da página, migrada,
 *   validada e resolvida para quem vê (FR-013, FR-047).
 *
 * Todas `{ public: true }` (sessão opcional, canais `panel` e `site`) e `ipRestricted: false`.
 * A resposta depende da sessão, por isso todas enviam `Vary: Cookie` (inclusive nos erros); o
 * `Cache-Control: no-store` de `/api` vem do núcleo.
 *
 * Quem vê com login: sessão válida de qualquer canal **sem** troca de senha pendente (a mesma
 * regra das folhas `/site-css/page-…` e das imagens restritas). Com a troca pendente, o menu e os
 * links tratam a pessoa como visitante, e a página restrita responde `must_change_password`.
 */

type C = Context<AppEnv>;
type Viewer = "anonymous" | "login";

/** Mesmo `404` para inexistente, rascunho, despublicada e excluída, com ou sem sessão (FR-038). */
const notFound = () => new AppError("not_found", { message: "Página não encontrada." });

function viewerOf(session: SessionInfo | null): Viewer {
  return session && !session.user.mustChangePassword ? "login" : "anonymous";
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function pageIdsOf(doc: Pick<Doc, "nodes">): number[] {
  const ids: number[] = [];
  for (const { link } of docLinks(doc)) if (link.kind === "page") ids.push(link.pageId);
  return ids;
}

export function publicSiteRoutes(r: Router, ctx: CoreContext): void {
  const site = () => siteInternals(ctx);

  function imageInfo(id: number): ImageInfo | null {
    if (!Number.isSafeInteger(id) || id < 1) return null;
    return (
      (ctx.db.prepare("SELECT sha256, ext, width, height FROM site_images WHERE id = ?").get(id) as
        | ImageInfo
        | undefined) ?? null
    );
  }

  /**
   * Resolução para quem vê (contracts/blocks.md, "Documento resolvido"): links `page` só para
   * páginas publicadas; "somente com login" só para quem vê com login; a inicial ganha `home`.
   */
  function resolver(pageIds: readonly number[], viewer: Viewer): ResolveDeps {
    const { repo } = site();
    const live = new Map(repo.livePageLinks(pageIds).map((p) => [p.id, p]));
    const homeId = repo.homePage()?.id;
    return {
      image: imageInfo,
      page(pageId) {
        const p = live.get(pageId);
        if (!p || (p.login_only === 1 && viewer !== "login")) return null;
        return pageId === homeId ? { slug: p.slug, home: true } : { slug: p.slug };
      },
    };
  }

  /** Menu publicado; ilegível ou ausente → vazio (nunca derruba o casco). */
  function liveNav(row: GlobalVersionRow | undefined): NavDoc {
    if (!row) return { v: 1, items: [] };
    const parsed = navDocSchema.safeParse(parseJson(row.doc));
    if (parsed.success) return parsed.data;
    ctx.logger.child({ module: "site" }).warn("Menu publicado inválido omitido na exibição", {
      kind: "nav",
      id: row.id,
      reason: "content_invalid",
    });
    return { v: 1, items: [] };
  }

  /** Endereço da folha gerada de uma versão global, ou `null` (sem versão ou sem folha). */
  function globalSheet(key: "theme" | "header" | "footer", row: GlobalVersionRow | undefined): string | null {
    return row ? site().stylesheets.urlFor(key, row.id, row.doc) : null;
  }

  function chrome(session: SessionInfo | null) {
    const { repo, content } = site();
    const viewer = viewerOf(session);
    const live = new Map(repo.liveGlobals().map((v) => [v.key, v]));
    const navRow = live.get("nav");
    const headerRow = live.get("header");
    const footerRow = live.get("footer");
    const themeRow = live.get("theme");

    const nav = liveNav(navRow);
    const header = content.readForDisplay(headerRow?.doc ?? null, {
      kind: "header",
      id: headerRow?.id ?? 0,
      scope: "header",
    });
    const footer = content.readForDisplay(footerRow?.doc ?? null, {
      kind: "footer",
      id: footerRow?.id ?? 0,
      scope: "footer",
    });
    const res = resolver([...navPageIds(nav), ...pageIdsOf(header), ...pageIdsOf(footer)], viewer);
    const navPublic: NavItemPublic[] = toPublicNav(nav, (pid) => res.page(pid));
    return {
      nav: navPublic,
      header: content.resolveDoc(header, res),
      footer: content.resolveDoc(footer, res),
      styles: {
        theme: globalSheet("theme", themeRow),
        header: globalSheet("header", headerRow),
        footer: globalSheet("footer", footerRow),
      },
      loginAvailable: ctx.service<SessionService>("auth").publicLoginAvailable(),
      // com sessão (mesmo com o login desligado ou troca pendente): o botão Sair continua
      session: session ? { displayName: session.user.displayName } : null,
    };
  }

  /**
   * Resposta de uma página publicada. `home`: rota da página inicial, que nunca responde `401`
   * (invariante 2 do data-model); se mesmo assim a versão publicada for restrita e quem vê não
   * tiver login, a resposta é o `404` comum, sem vazar o conteúdo.
   */
  function pageResponse(row: LivePageRow | undefined, session: SessionInfo | null, home: boolean) {
    if (!row) throw notFound();
    if (row.login_only === 1 && viewerOf(session) !== "login") {
      if (home) throw notFound();
      if (!session) {
        throw new AppError("unauthenticated", {
          reason: "login_required",
          message: "Entre para ver esta página.",
        });
      }
      throw new AppError("unauthenticated", {
        reason: "must_change_password",
        message: "Troque sua senha para continuar.",
      });
    }
    const { content, stylesheets } = site();
    const shown = content.readForDisplay(row.doc, { kind: "page", id: row.version_id, scope: "page" });
    const doc = content.resolveDoc(shown, resolver(pageIdsOf(shown), viewerOf(session)));
    return {
      page: {
        id: row.id,
        slug: row.slug,
        title: row.title,
        loginOnly: row.login_only === 1,
        isHome: row.is_home === 1,
        publishedAt: row.published_at,
        doc,
        styles: { page: stylesheets.urlFor("page", row.version_id, row.doc) },
      },
    };
  }

  const opts = { access: { public: true }, ipRestricted: false } as const;
  const vary = (c: C) => c.header("Vary", "Cookie");

  r.get("/public/chrome", opts, (c) => {
    vary(c);
    return c.json(chrome(c.get("session")));
  });

  // registrada antes de `:slug`; `home` é palavra reservada (data-model.md, "Palavras reservadas")
  r.get("/public/pages/home", opts, (c) => {
    vary(c);
    return c.json(pageResponse(site().repo.liveHomePage(), c.get("session"), true));
  });

  r.get("/public/pages/:slug", opts, (c) => {
    vary(c);
    const slug = c.req.param("slug");
    const row = isSlugFormat(slug) ? site().repo.livePageBySlug(slug) : undefined;
    return c.json(pageResponse(row, c.get("session"), false));
  });
}
