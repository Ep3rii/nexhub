import { rmSync } from "node:fs";
import type { Readable } from "node:stream";
import type { ErrorBody } from "@nexhub/shared";
import type { ImageListQuery, ImagePatch } from "@nexhub/shared/schemas/site";
import { transaction } from "../../../core/db/connection.ts";
import { AppError } from "../../../core/http/errors.ts";
import type { AuthUser, CoreContext } from "../../../core/modules/types.ts";
import type { AccessService } from "../../service-contracts.ts";
import { siteInternals } from "../index.ts";
import { inScope } from "../pages.service.ts";
import { IMAGE_MOUNT } from "./access.ts";
import { imagePath, type SiteImageRow, storeImage } from "./store.ts";

/**
 * Serviço das imagens do site no painel (T074; contracts/api.md, "Imagens"; data-model.md
 * `site_images`, "Permissões" e "Auditoria"; research R11, R12 e R14).
 *
 * - A permissão da rota (`site.pages: edit` para enviar e alterar, `view` para ler, `delete` para
 *   excluir) é da guarda; as imagens não têm dono nem área.
 * - "Onde é usada" e a lista de usos do `409 image_in_use` só trazem id e título de documento que
 *   quem pede pode ver (`authz.filter` de `site.pages` com alcance e áreas; seções compartilhadas
 *   e as pessoais da própria pessoa; modelos). O resto sai só nas contagens de `hidden`.
 * - Auditoria `site.image.upload`, `site.image.update` e `site.image.delete` (`motivo: "manual"`).
 */

const RESOURCE = "site.pages";
const NOT_FOUND = "Imagem não encontrada.";

/** Quem faz a operação (a sessão do painel) e o IP, para a auditoria. */
export interface ImageActor {
  user: AuthUser;
  ip?: string | undefined;
}

export interface UserRef {
  id: number;
  displayName: string;
}

export interface ImageItem {
  id: number;
  src: string;
  mime: string;
  bytes: number;
  width: number;
  height: number;
  altDefault: string | null;
  uploadedAt: string;
  uploadedBy: UserRef | null;
  usageCount: number;
}

export type ImageUsageKind = "page" | "nav" | "header" | "footer" | "section" | "template";
export type ImageUsageWhere = "draft" | "live" | "history" | "saved";

export interface ImageUsage {
  kind: ImageUsageKind;
  id?: number;
  title?: string;
  where: ImageUsageWhere;
}

export interface ImageUsageList {
  usage: ImageUsage[];
  hidden: { pages: number; personalSections: number };
}

/** Linha bruta de uso (uma por referência em `site_refs`). */
interface UsageRow {
  kind: ImageUsageKind;
  where: ImageUsageWhere;
  id: number | null;
  title: string | null;
  owner_id: number | null;
  area_id: number | null;
  shared: number | null;
}

/**
 * `409 conflict/image_in_use` com a lista de usos já filtrada (mesma regra do "onde é usada").
 * Como no `SiteContentError`, o corpo leva campos além do formato da 001.
 */
export class ImageInUseError extends AppError {
  readonly list: ImageUsageList;

  constructor(list: ImageUsageList) {
    super("conflict", {
      reason: "image_in_use",
      message: "A imagem está em uso. Retire-a dos documentos antes de excluir.",
    });
    this.name = "ImageInUseError";
    this.list = list;
  }

  override toBody(ref: string): ErrorBody {
    const body = super.toBody(ref);
    const error = { ...body.error, usage: this.list.usage, hidden: this.list.hidden };
    return { error } as unknown as ErrorBody;
  }
}

/** `src` público da imagem (`/media/site/<sha256>.<ext>`). */
export function imageSrc(row: Pick<SiteImageRow, "sha256" | "ext">): string {
  return `${IMAGE_MOUNT}/${row.sha256}.${row.ext}`;
}

/** `%`, `_` e `\` literais no `LIKE … ESCAPE '\'`. */
function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** Usos de uma imagem, um por linha de `site_refs`, com os dados para o filtro de alcance. */
const USAGE_SQL = `
  SELECT 'page' AS kind, 'draft' AS "where", p.id AS id, p.draft_title AS title,
    p.owner_id AS owner_id, p.area_id AS area_id, NULL AS shared
  FROM site_refs r JOIN site_pages p ON p.id = r.source_id
  WHERE r.target_kind = 'image' AND r.target_id = ?1 AND r.source_kind = 'page_draft'
  UNION ALL
  SELECT 'page', CASE WHEN p.live_version_id = v.id THEN 'live' ELSE 'history' END, p.id, v.title,
    p.owner_id, p.area_id, NULL
  FROM site_refs r
    JOIN site_page_versions v ON v.id = r.source_id
    JOIN site_pages p ON p.id = v.page_id
  WHERE r.target_kind = 'image' AND r.target_id = ?1 AND r.source_kind = 'page_version'
  UNION ALL
  SELECT r.source_key, 'draft', NULL, NULL, NULL, NULL, NULL
  FROM site_refs r
  WHERE r.target_kind = 'image' AND r.target_id = ?1 AND r.source_kind = 'global_draft'
  UNION ALL
  SELECT r.source_key,
    CASE WHEN EXISTS (
      SELECT 1 FROM site_globals g WHERE g.key = r.source_key AND g.live_version_id = r.source_id
    ) THEN 'live' ELSE 'history' END,
    NULL, NULL, NULL, NULL, NULL
  FROM site_refs r
  WHERE r.target_kind = 'image' AND r.target_id = ?1 AND r.source_kind = 'global_version'
  UNION ALL
  SELECT 'section', 'saved', s.id, s.name, s.owner_id, NULL, s.shared
  FROM site_refs r JOIN site_sections s ON s.id = r.source_id
  WHERE r.target_kind = 'image' AND r.target_id = ?1 AND r.source_kind = 'section'
  UNION ALL
  SELECT 'template', 'saved', t.id, t.name, NULL, NULL, NULL
  FROM site_refs r JOIN site_templates t ON t.id = r.source_id
  WHERE r.target_kind = 'image' AND r.target_id = ?1 AND r.source_kind = 'template'
  ORDER BY 1, 2, 3`;

const NO_REFS = `NOT EXISTS (SELECT 1 FROM site_refs r WHERE r.target_kind = 'image' AND r.target_id = site_images.id)`;

export function createImagesService(ctx: CoreContext) {
  const { repo } = siteInternals(ctx);
  const db = () => ctx.db.get();
  const access = () => ctx.service<AccessService>("access");

  function audit(actor: ImageActor, action: string, itemId: number, summary: Record<string, unknown>): void {
    ctx.audit.record({
      userId: actor.user.id,
      username: actor.user.username,
      action,
      resource: RESOURCE,
      itemId: String(itemId),
      outcome: "success",
      summary,
      ...(actor.ip ? { ip: actor.ip } : {}),
    });
  }

  function row(id: number): SiteImageRow | undefined {
    if (!Number.isSafeInteger(id) || id < 1) return undefined;
    return db().prepare("SELECT * FROM site_images WHERE id = ?").get(id) as SiteImageRow | undefined;
  }

  function load(id: number): SiteImageRow {
    const r = row(id);
    if (!r) throw new AppError("not_found", { message: NOT_FOUND });
    return r;
  }

  function usageCount(id: number): number {
    const r = db()
      .prepare("SELECT COUNT(*) AS n FROM site_refs WHERE target_kind = 'image' AND target_id = ?")
      .get(id) as { n: number };
    return Number(r.n);
  }

  function names(ids: Array<number | null>): (id: number | null) => UserRef | null {
    const list = [...new Set(ids.filter((x): x is number => typeof x === "number"))];
    const map = list.length > 0 ? access().displayNames(list) : new Map<number, string>();
    return (id) => {
      if (id === null) return null;
      const displayName = map.get(id);
      return displayName === undefined ? null : { id, displayName };
    };
  }

  function toItem(r: SiteImageRow, count: number, who: (id: number | null) => UserRef | null): ImageItem {
    return {
      id: r.id,
      src: imageSrc(r),
      mime: r.mime,
      bytes: r.bytes,
      width: r.width,
      height: r.height,
      altDefault: r.alt_default,
      uploadedAt: r.uploaded_at,
      uploadedBy: who(r.uploaded_by),
      usageCount: count,
    };
  }

  /**
   * Usos filtrados para quem pede: páginas fora do alcance de `view` e seções pessoais de outras
   * pessoas só entram nas contagens de `hidden`. Cada documento aparece uma vez por `where`.
   */
  async function usageFor(actor: ImageActor, imageId: number): Promise<ImageUsageList> {
    const rows = db().prepare(USAGE_SQL).all(imageId) as unknown as UsageRow[];
    const f = await ctx.authz.filter(actor.user, RESOURCE, "view");
    const usage: ImageUsage[] = [];
    const seen = new Set<string>();
    const hiddenPages = new Set<number>();
    const hiddenSections = new Set<number>();
    for (const r of rows) {
      if (r.kind === "page" && r.id !== null) {
        if (!inScope(f, { owner_id: r.owner_id, area_id: r.area_id })) {
          hiddenPages.add(r.id);
          continue;
        }
      } else if (r.kind === "section" && r.id !== null) {
        if (r.shared !== 1 && r.owner_id !== actor.user.id) {
          hiddenSections.add(r.id);
          continue;
        }
      }
      const key = `${r.kind}:${r.id ?? ""}:${r.where}`;
      if (seen.has(key)) continue;
      seen.add(key);
      usage.push({
        kind: r.kind,
        ...(r.id !== null ? { id: r.id } : {}),
        ...(r.title !== null ? { title: r.title } : {}),
        where: r.where,
      });
    }
    return { usage, hidden: { pages: hiddenPages.size, personalSections: hiddenSections.size } };
  }

  return {
    /** `POST /site/images`: grava o envio (stream com contador) e audita, mesmo duplicada. */
    async upload(actor: ImageActor, body: Readable | AsyncIterable<Uint8Array>) {
      const { image, duplicate } = await storeImage(
        { db, dataDir: ctx.config.dataDir, maxBytes: ctx.config.imageMaxBytes, clock: ctx.clock },
        body,
        actor.user.id,
      );
      audit(actor, "site.image.upload", image.id, {
        sha256: image.sha256,
        mime: image.mime,
        bytes: image.bytes,
        width: image.width,
        height: image.height,
        duplicada: duplicate,
      });
      return {
        duplicate,
        body: {
          id: image.id,
          sha256: image.sha256,
          src: imageSrc(image),
          mime: image.mime,
          bytes: image.bytes,
          width: image.width,
          height: image.height,
          altDefault: image.alt_default,
          duplicate,
        },
      };
    },

    /** `GET /site/images`: paginado, mais recentes primeiro; `maxBytes` = limite efetivo. */
    list(q: ImageListQuery) {
      const where: string[] = [];
      const args: string[] = [];
      if (q.q) {
        where.push(`(alt_default LIKE ? ESCAPE '\\' OR sha256 LIKE ? ESCAPE '\\')`);
        args.push(`%${likeEscape(q.q)}%`, `${likeEscape(q.q.toLowerCase())}%`);
      }
      const w = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
      const total = Number(
        (
          db()
            .prepare(`SELECT COUNT(*) AS n FROM site_images ${w}`)
            .get(...args) as { n: number }
        ).n,
      );
      const rows = db()
        .prepare(
          `SELECT site_images.*,
             (SELECT COUNT(*) FROM site_refs r WHERE r.target_kind = 'image' AND r.target_id = site_images.id)
               AS usage_count
           FROM site_images ${w} ORDER BY uploaded_at DESC, id DESC LIMIT ? OFFSET ?`,
        )
        .all(...args, q.pageSize, (q.page - 1) * q.pageSize) as unknown as Array<
        SiteImageRow & { usage_count: number }
      >;
      const who = names(rows.map((r) => r.uploaded_by));
      return {
        items: rows.map((r) => toItem(r, Number(r.usage_count), who)),
        page: q.page,
        pageSize: q.pageSize,
        total,
        maxBytes: ctx.config.imageMaxBytes,
      };
    },

    /** `GET /site/images/:id`: o item, "onde é usada" filtrado, `hidden` e `version`. */
    async get(actor: ImageActor, id: number) {
      const r = load(id);
      const list = await usageFor(actor, r.id);
      return { ...toItem(r, usageCount(r.id), names([r.uploaded_by])), ...list, version: r.version };
    },

    /** `PATCH /site/images/:id`: texto alternativo padrão, com `version`. */
    update(actor: ImageActor, id: number, patch: ImagePatch) {
      const r = load(id);
      if (r.version !== patch.version) throw new AppError("conflict", { reason: "version_mismatch" });
      if (r.alt_default === patch.altDefault) return { version: r.version };
      return transaction(db(), () => {
        const changed = Number(
          db()
            .prepare(
              "UPDATE site_images SET alt_default = ?, version = version + 1 WHERE id = ? AND version = ?",
            )
            .run(patch.altDefault, r.id, patch.version).changes,
        );
        if (changed === 0) throw new AppError("conflict", { reason: "version_mismatch" });
        audit(actor, "site.image.update", r.id, {
          sha256: r.sha256,
          alteracoes: { altDefault: { de: r.alt_default, para: patch.altDefault } },
        });
        return { version: r.version + 1 };
      });
    },

    /**
     * `DELETE /site/images/:id?version=`: só sem referência (`409 image_in_use` com a lista
     * filtrada). A linha sai na transação (reconferindo a ausência de referências); o arquivo,
     * logo depois — se falhar, o `site.images.gc` o remove como arquivo sem linha.
     */
    async remove(actor: ImageActor, id: number, version: number): Promise<void> {
      const r = load(id);
      if (r.version !== version) throw new AppError("conflict", { reason: "version_mismatch" });
      if (repo.isReferenced({ kind: "image", id: r.id }))
        throw new ImageInUseError(await usageFor(actor, r.id));
      const removed = transaction(db(), () => {
        const n = Number(
          db()
            .prepare(`DELETE FROM site_images WHERE id = ? AND version = ? AND ${NO_REFS}`)
            .run(r.id, version).changes,
        );
        if (n > 0) audit(actor, "site.image.delete", r.id, { sha256: r.sha256, motivo: "manual" });
        return n > 0;
      });
      if (!removed) {
        // mudou entre a leitura e a exclusão: apagada, alterada ou passou a ser usada
        const now = row(r.id);
        if (!now) throw new AppError("not_found", { message: NOT_FOUND });
        if (now.version !== version) throw new AppError("conflict", { reason: "version_mismatch" });
        throw new ImageInUseError(await usageFor(actor, r.id));
      }
      try {
        rmSync(imagePath(ctx.config.dataDir, r), { force: true });
      } catch (err) {
        ctx.logger.warn("Não foi possível apagar o arquivo da imagem.", {
          sha256: r.sha256,
          erro: err instanceof Error ? err.message : String(err),
        });
      }
    },
  };
}

export type ImagesService = ReturnType<typeof createImagesService>;
