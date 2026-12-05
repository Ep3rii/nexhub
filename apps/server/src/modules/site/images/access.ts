import type { DatabaseSync } from "node:sqlite";
import type { Authz, PublicCache, PublicFileMount, SessionInfo } from "../../../core/modules/types.ts";
import type { SiteRepo } from "../repo.ts";
import { IMAGE_DIR } from "./store.ts";

// Entrega de `/media/site/<sha256>.<ext>` (research R12): o núcleo valida o nome, resolve a sessão
// e aplica os cabeçalhos fixos; aqui o módulo decide o acesso pela classe da imagem, derivada de
// `site_refs` a cada pedido. Quem não tem acesso recebe o mesmo `404` de uma imagem inexistente.

export const IMAGE_MOUNT = "/media/site";
/** Nome estrito: SHA-256 em hex minúsculo e a extensão gravada. */
export const IMAGE_NAME_RE = /^[0-9a-f]{64}\.(?:png|jpg|webp)$/;

export interface ImageAccessDeps {
  db: () => DatabaseSync;
  repo: Pick<SiteRepo, "imageAccessClass" | "refsTo">;
  authz: Pick<Authz, "filter">;
}

export type ImageLookup = { contentType: string; cache: PublicCache } | null;

export function createImageAccess(deps: ImageAccessDeps) {
  /** A sessão tem a ação em algum alcance (o mesmo critério do `authz.check`). */
  async function can(session: SessionInfo, resource: string): Promise<boolean> {
    const f = await deps.authz.filter(session.user, resource, "view");
    return !("none" in f && f.none);
  }

  /** Referenciada pelo cabeçalho ou rodapé (rascunho ou versão): vale `site.layout: view`. */
  function usedByHeaderOrFooter(imageId: number): boolean {
    return deps.repo
      .refsTo({ kind: "image", id: imageId })
      .some(
        (r) =>
          (r.source_kind === "global_draft" || r.source_kind === "global_version") &&
          (r.source_key === "header" || r.source_key === "footer"),
      );
  }

  /**
   * Classe e cache (research R12):
   * - pública: sem sessão, cache imutável (no navegador);
   * - restrita: sessão válida de qualquer canal, sem troca de senha pendente, `no-store`;
   * - interna: sessão `panel` com `site.pages: view` (ou `site.layout: view` quando a referência
   *   é de `header`/`footer`), sem troca de senha pendente, `no-store`.
   */
  async function lookup(name: string, session: SessionInfo | null): Promise<ImageLookup> {
    if (!IMAGE_NAME_RE.test(name)) return null;
    const dot = name.indexOf(".");
    const sha256 = name.slice(0, dot);
    const ext = name.slice(dot + 1);
    const row = deps.db().prepare("SELECT id, mime, ext FROM site_images WHERE sha256 = ?").get(sha256) as
      | { id: number; mime: string; ext: string }
      | undefined;
    if (!row || row.ext !== ext) return null;

    const cls = deps.repo.imageAccessClass(row.id);
    if (cls === "public") return { contentType: row.mime, cache: "immutable" };
    if (!session || session.user.mustChangePassword) return null;
    if (cls === "restricted") return { contentType: row.mime, cache: "no-store" };

    if (session.channel !== "panel") return null;
    if (await can(session, "site.pages")) return { contentType: row.mime, cache: "no-store" };
    if (usedByHeaderOrFooter(row.id) && (await can(session, "site.layout"))) {
      return { contentType: row.mime, cache: "no-store" };
    }
    return null;
  }

  /** Registro `publicFiles` `dir` do módulo (montado pelo núcleo fora de `/api`). */
  function mount(): PublicFileMount {
    return { mount: IMAGE_MOUNT, namePattern: IMAGE_NAME_RE, kind: "dir", dir: IMAGE_DIR, lookup };
  }

  return { lookup, mount };
}

export type ImageAccess = ReturnType<typeof createImageAccess>;
