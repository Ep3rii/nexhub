import { createHash } from "node:crypto";
import {
  GENERATOR_VERSION,
  generateNodeCss,
  generateThemeCss,
  StylesheetLimitError,
} from "@nexhub/shared/site/style/generate";
import type { Logger } from "../../core/log/index.ts";
import type { PublicCache, PublicFileMount, SessionInfo } from "../../core/modules/types.ts";
import type { ImageInfo, SiteContent } from "./content.ts";
import type { SiteRepo } from "./repo.ts";

/**
 * Folhas de estilo geradas do site em `/site-css/*` (T041; research R4; contracts/api.md,
 * "Arquivos públicos fora de `/api`"; contracts/blocks.md, "Geração das folhas de estilo").
 *
 * - **Nome**: `<escopo>-<id da versão>-<hash>.css`, com `id` = `site_page_versions.id` (`page`) ou
 *   `site_global_versions.id` da própria chave (`header`, `footer`, `theme`) e `hash` = 16
 *   primeiros hex do SHA-256 da folha. Id com zero à esquerda não é o nome canônico → `404`.
 * - **Acesso**: tema, cabeçalho e rodapé são públicos; a folha de uma página segue a página
 *   **atual** (publicada e sem "somente com login" → pública e imutável; "somente com login" →
 *   sessão válida de qualquer canal, sem troca de senha pendente, `no-store`; despublicada,
 *   excluída ou sem acesso → o mesmo `404`). O acesso é decidido antes de gerar.
 * - **Geração**: a versão é lida para exibição (migrada, sem nós e valores inválidos, com aviso no
 *   log só com `kind`, `id`, `path` e `reason`), as imagens de fundo são resolvidas para o `src`
 *   de `site_images` e o gerador puro do `shared` produz a folha. O hash do nome precisa bater com
 *   o recalculado (a versão do gerador pode ter mudado) → senão `404`.
 * - **Cache**: LRU em memória de até 256 folhas, chaveado pelo hash do conteúdo de entrada (texto
 *   guardado da versão + escopo + `GENERATOR_VERSION`; o tema não entra na folha de nós). Por isso
 *   continua certo depois de restaurar um backup ou publicar o tema. As imagens usadas ficam na
 *   entrada e são reconferidas a cada acerto; se alguma mudou, a folha é gerada de novo.
 */

export type SheetScope = "page" | "header" | "footer" | "theme";

/** Padrão do nome servido (contracts/api.md); o resto é `404` no núcleo. */
export const STYLESHEET_NAME_RE = /^(page|header|footer|theme)-[0-9]{1,12}-[0-9a-f]{16}\.css$/;

export const STYLESHEET_MOUNT = "/site-css";
export const STYLESHEET_CACHE_MAX = 256;

const NAME_PARTS = /^(page|header|footer|theme)-([0-9]{1,12})-([0-9a-f]{16})\.css$/;
const CSS_TYPE = "text/css; charset=utf-8";

export interface StylesheetDeps {
  repo: SiteRepo;
  content: SiteContent;
  log: Logger;
  /** Imagem de `site_images` pelo id (ou `null`). */
  image(id: number): ImageInfo | null;
}

interface CacheEntry {
  css: string;
  hash: string;
  /** Imagens consultadas na geração, com o `src` obtido (`null` = inexistente). */
  images: Array<[id: number, src: string | null]>;
}

const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

const srcOf = (info: ImageInfo | null): string | null =>
  info ? `/media/site/${info.sha256}.${info.ext}` : null;

export function createStylesheets(deps: StylesheetDeps) {
  const log = deps.log.child({ module: "site" });
  const cache = new Map<string, CacheEntry>();

  function remember(key: string, entry: CacheEntry): void {
    cache.delete(key);
    cache.set(key, entry);
    while (cache.size > STYLESHEET_CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }

  function hit(key: string): CacheEntry | null {
    const entry = cache.get(key);
    if (!entry) return null;
    for (const [id, src] of entry.images) {
      if (srcOf(deps.image(id)) !== src) {
        cache.delete(key);
        return null;
      }
    }
    // mais recente no fim (LRU)
    cache.delete(key);
    cache.set(key, entry);
    return entry;
  }

  /** Folha da versão (texto guardado em `raw`); `null` se passou do limite do gerador. */
  function sheet(scope: SheetScope, id: number, raw: string): CacheEntry | null {
    const key = sha256(`nx-css\0${GENERATOR_VERSION}\0${scope}\0${raw}`);
    const cached = hit(key);
    if (cached) return cached;
    const images: CacheEntry["images"] = [];
    let css: string;
    try {
      if (scope === "theme") {
        let theme: unknown = null;
        try {
          theme = JSON.parse(raw);
        } catch {
          // tema ilegível: o gerador revalida e usa a semente
        }
        css = generateThemeCss(theme);
      } else {
        const shown = deps.content.readForDisplay(raw, { kind: scope, id, scope });
        const resolved = deps.content.resolveDoc(shown, {
          image: (imageId) => {
            const info = deps.image(imageId);
            images.push([imageId, srcOf(info)]);
            return info;
          },
          // links não entram na folha
          page: () => null,
        });
        css = generateNodeCss(resolved, scope);
      }
    } catch (err) {
      // Só o tipo e o id da versão (Constituição V); não acontece com documentos válidos.
      log.error("Não foi possível gerar a folha de estilo.", {
        kind: scope,
        id,
        reason: err instanceof StylesheetLimitError ? "stylesheet_limit" : "stylesheet_error",
      });
      return null;
    }
    const entry: CacheEntry = { css, hash: sha256(css).slice(0, 16), images };
    remember(key, entry);
    return entry;
  }

  /** Página atual da versão: acesso (`null` = sem acesso, `404`). */
  function pageAccess(
    versionId: number,
    session: SessionInfo | null,
  ): { raw: string; cache: PublicCache } | null {
    const version = deps.repo.pageVersionById(versionId);
    if (!version) return null;
    const page = deps.repo.page(version.page_id);
    if (!page || page.live_version_id === null) return null;
    const live =
      page.live_version_id === version.id ? version : deps.repo.pageVersionById(page.live_version_id);
    if (!live) return null;
    if (live.login_only !== 1) return { raw: version.doc, cache: "immutable" };
    if (!session || session.user.mustChangePassword) return null;
    return { raw: version.doc, cache: "no-store" };
  }

  /** Conteúdo e cache de `<mount>/<name>`, ou `null` (`404`). */
  function produce(
    name: string,
    session: SessionInfo | null,
  ): { body: string; contentType: string; cache: PublicCache } | null {
    const m = NAME_PARTS.exec(name);
    if (!m) return null;
    const scope = m[1] as SheetScope;
    const idText = m[2] as string;
    const id = Number(idText);
    if (!Number.isSafeInteger(id) || id < 1 || String(id) !== idText) return null;

    let raw: string;
    let cacheMode: PublicCache;
    if (scope === "page") {
      const access = pageAccess(id, session);
      if (!access) return null;
      raw = access.raw;
      cacheMode = access.cache;
    } else {
      const version = deps.repo.globalVersionById(id);
      if (!version || version.key !== scope) return null;
      raw = version.doc;
      cacheMode = "immutable";
    }

    const entry = sheet(scope, id, raw);
    if (!entry || entry.hash !== m[3]) return null;
    return { body: entry.css, contentType: CSS_TYPE, cache: cacheMode };
  }

  /**
   * Nome servido da folha de uma versão (para `styles` de `/public/pages` e `/public/chrome`),
   * ou `null` se a folha não pôde ser gerada. Não confere acesso.
   */
  function nameFor(scope: SheetScope, versionId: number, raw: string): string | null {
    const entry = sheet(scope, versionId, raw);
    return entry ? `${scope}-${versionId}-${entry.hash}.css` : null;
  }

  /** Endereço completo (`/site-css/<nome>`), ou `null`. */
  function urlFor(scope: SheetScope, versionId: number, raw: string): string | null {
    const n = nameFor(scope, versionId, raw);
    return n ? `${STYLESHEET_MOUNT}/${n}` : null;
  }

  /** Registro `publicFiles` `generated` do módulo (montado pelo núcleo fora de `/api`). */
  function mount(): PublicFileMount {
    return { mount: STYLESHEET_MOUNT, namePattern: STYLESHEET_NAME_RE, kind: "generated", produce };
  }

  return { produce, nameFor, urlFor, mount, cacheSize: () => cache.size };
}

export type Stylesheets = ReturnType<typeof createStylesheets>;
