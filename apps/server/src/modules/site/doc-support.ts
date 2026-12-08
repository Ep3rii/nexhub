import { type Doc, docLinks } from "@nexhub/shared/site/doc";
import { THEME_SEED, themeDocSchema } from "@nexhub/shared/site/theme";
import type { CoreContext } from "../../core/modules/types.ts";
import type { ContentFailure, ImageInfo, ResolveDeps } from "./content.ts";
import { SiteContentError, type ThemeRef } from "./errors.ts";
import { siteInternals } from "./index.ts";

/**
 * Apoio comum aos documentos de nós no painel (páginas, cabeçalho e rodapé): tema publicado para o
 * contraste, resolução de imagens e links e avisos dos links internos.
 */

export type PageWarningKind = "broken_link" | "restricted_link" | "image_missing" | "incomplete";

export interface PageWarning {
  path: string;
  field?: string | undefined;
  kind: PageWarningKind;
  message: string;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Páginas citadas pelos links do documento. */
export function pageIdsOf(doc: Pick<Doc, "nodes">): number[] {
  const ids: number[] = [];
  for (const { link } of docLinks(doc)) if (link.kind === "page") ids.push(link.pageId);
  return ids;
}

export function createDocSupport(ctx: CoreContext) {
  const { repo } = siteInternals(ctx);

  /** Tema publicado atual (`versionId` 0 = semente, se não houver versão legível). */
  function currentTheme(): ThemeRef {
    const row = repo.liveGlobal("theme");
    if (row) {
      const parsed = themeDocSchema.safeParse(parseJson(row.doc));
      if (parsed.success) return { versionId: row.id, doc: parsed.data };
    }
    return { versionId: 0, doc: THEME_SEED };
  }

  /** Tema publicado, só quando quem editou informou outro (`themeVersionId`; research R25). */
  function staleTheme(themeVersionId: number | undefined): ThemeRef | undefined {
    if (themeVersionId === undefined) return undefined;
    const theme = currentTheme();
    return theme.versionId === themeVersionId ? undefined : theme;
  }

  function contentError(failure: ContentFailure, themeVersionId?: number): SiteContentError {
    return new SiteContentError(failure, staleTheme(themeVersionId));
  }

  function imageInfo(id: number): ImageInfo | null {
    if (!Number.isSafeInteger(id) || id < 1) return null;
    return (
      (ctx.db.prepare("SELECT sha256, ext, width, height FROM site_images WHERE id = ?").get(id) as
        | ImageInfo
        | undefined) ?? null
    );
  }

  const imageExists = (id: number) => imageInfo(id) !== null;

  /**
   * Resolução para quem vê (contracts/blocks.md, "Documento resolvido"): links `page` só para
   * páginas publicadas; "somente com login" só para `login`; a página inicial ganha `home`.
   */
  function resolver(pageIds: readonly number[], viewer: "anonymous" | "login"): ResolveDeps {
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

  /** Avisos dos links internos: destino não publicado (`broken_link`) ou restrito (`restricted_link`). */
  function linkWarnings(doc: Pick<Doc, "nodes">, selfLoginOnly: boolean): PageWarning[] {
    const links = docLinks(doc);
    const live = new Map(repo.livePageLinks(pageIdsOf(doc)).map((p) => [p.id, p]));
    const out: PageWarning[] = [];
    for (const { path, link } of links) {
      if (link.kind !== "page") continue;
      const target = live.get(link.pageId);
      if (!target) {
        out.push({
          path,
          kind: "broken_link",
          message: "O link aponta para uma página que não está publicada.",
        });
      } else if (target.login_only === 1 && !selfLoginOnly) {
        out.push({
          path,
          kind: "restricted_link",
          message: "O link aponta para uma página somente com login: visitantes sem login não vão vê-la.",
        });
      }
    }
    return out;
  }

  return { currentTheme, staleTheme, contentError, imageExists, resolver, linkWarnings };
}
