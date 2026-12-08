import type { Action } from "@nexhub/shared";
import type {
  PageCreate,
  PageDraft,
  PageListQuery,
  PageStatus,
  PreviewBody,
  ReviewState,
} from "@nexhub/shared/schemas/site";
import { type Doc, type DocNode, docLinks, validateDoc } from "@nexhub/shared/site/doc";
import {
  type NavDoc,
  type NavItemPublic,
  navDocSchema,
  navPageIds,
  toPublicNav,
} from "@nexhub/shared/site/nav";
import { checkSlug, slugMessage } from "@nexhub/shared/site/slug";
import { THEME_SEED, type ThemeDoc, themeDocSchema } from "@nexhub/shared/site/theme";
import { cloneWithNewIds } from "@nexhub/shared/site/tree";
import { transaction } from "../../core/db/connection.ts";
import { AppError } from "../../core/http/errors.ts";
import type { AuthUser, Authz, CoreContext } from "../../core/modules/types.ts";
import type { AccessService } from "../service-contracts.ts";
import type { ContentFailure, ImageInfo, ResolveDeps } from "./content.ts";
import { SiteContentError, type ThemeRef } from "./errors.ts";
import { siteInternals } from "./index.ts";
import { type PageRow, type PageScope, pageStatus } from "./repo.ts";

/**
 * Serviço de páginas do site (T070, T076; data-model.md, "Transições", "Situação da página" e
 * "Auditoria"; contracts/api.md, "Páginas").
 *
 * - **Alcance** (`authz.filter` com `own`/`all` e áreas, research R14): página fora do alcance de
 *   `view` responde `404` (não revela que existe); visível mas fora do alcance da ação de escrita
 *   responde `403`, auditado aqui mesmo como `site.pages.<ação>` (a recusa não depende da rota).
 * - **Ordem das verificações** da publicação: `draftRev` (`409 rev_mismatch`), `version`
 *   (`409 version_mismatch`), validação de publicação e contraste com o tema publicado
 *   (`400`), página inicial nunca "somente com login" (`409 home_login_only`).
 * - **Transações**: a gravação, o encerramento das sessões de edição e o evento de auditoria vão
 *   juntos (a validação, assíncrona por causa dos validadores registrados, roda antes; o
 *   repositório reconfere `version`/`draftRev` dentro da transação).
 * - **Sessões de edição** (FR-017a, research R25): o agrupamento dos salvamentos automáticos é do
 *   `edit-sessions.ts` (T071), ligado por `PageEditSessionHooks` (o padrão usa as sessões do
 *   módulo; os testes podem trocar os ganchos). Só o salvamento que abre a sessão grava o evento
 *   `origem: "auto"`, com `sessao` e, quando ela nasce por mudança sensível, os `campos`.
 */

// ------------------------------------------------------------------ tipos

/** Quem faz a operação (a sessão do painel) e o IP, para a auditoria. */
export interface Actor {
  user: AuthUser;
  ip?: string | undefined;
}

/** Motivos de encerramento de sessão de edição disparados pelo serviço de páginas. */
export type PageSessionCloseReason = "manual_save" | "publish" | "submit" | "return" | "restore" | "delete";

export interface PageSaveInfo {
  pageId: number;
  userId: number;
  autosave: boolean;
  /** `draft_rev` depois do salvamento. */
  rev: number;
  /** Área, endereço ou "somente com login" mudaram neste salvamento. */
  metadataChanged: boolean;
  now: string;
}

/**
 * Ganchos das sessões de edição (T071). Chamados **dentro** da transação da gravação.
 * `onSave` decide se o salvamento grava o evento `site.page.update` e devolve o token da sessão
 * (`summary.sessao`); `campos` = o evento leva as mudanças de área, endereço e "somente com login".
 */
export interface PageEditSessionHooks {
  onSave(info: PageSaveInfo): { audit: boolean; sessao?: string | undefined; campos?: boolean | undefined };
  closeAll(pageId: number, reason: PageSessionCloseReason, now: string): void;
}

export type PageWarningKind = "broken_link" | "restricted_link" | "image_missing" | "incomplete";

export interface PageWarning {
  path: string;
  field?: string | undefined;
  kind: PageWarningKind;
  message: string;
}

export interface UserRef {
  id: number;
  displayName: string;
}

export interface PageListItem {
  id: number;
  slug: string;
  title: string;
  status: PageStatus;
  review: ReviewState;
  isHome: boolean;
  loginOnly: boolean;
  areaId: number | null;
  owner: UserRef | null;
  updatedAt: string;
  publishedAt: string | null;
  liveVersion: number | null;
}

export interface PageDetail {
  id: number;
  slug: string;
  slugLocked: boolean;
  isHome: boolean;
  status: PageStatus;
  areaId: number | null;
  owner: UserRef | null;
  draft: {
    title: string;
    loginOnly: boolean;
    doc: Doc;
    rev: number;
    savedAt: string;
    savedBy: UserRef | null;
  };
  live: {
    number: number;
    rev: number;
    title: string;
    loginOnly: boolean;
    publishedAt: string | null;
    publishedBy: UserRef | null;
  } | null;
  review: {
    state: ReviewState;
    comment?: string;
    submittedBy?: UserRef | null;
    submittedAt?: string;
    reviewedBy?: UserRef | null;
    reviewedAt?: string;
  };
  warnings: PageWarning[];
  theme: ThemeRef;
  version: number;
}

export interface PageVersionItem {
  number: number;
  title: string;
  loginOnly: boolean;
  createdAt: string;
  createdBy: UserRef | null;
  live: boolean;
}

export interface PreviewResult {
  doc: Doc;
  nav: NavItemPublic[];
  header: Doc;
  footer: Doc;
  theme: ThemeDoc;
  warnings: Array<{ path: string; field?: string | undefined; kind: string; message: string }>;
}

type Filter = Awaited<ReturnType<Authz["filter"]>>;

const RESOURCE = "site.pages";

const NOT_FOUND = "Página não encontrada.";
const VERSION_NOT_FOUND = "Versão não encontrada.";
const AREA_REQUIRED = "Escolha uma das suas áreas.";
const AREA_UNKNOWN = "Área não encontrada.";

// ------------------------------------------------------------------ utilidades

/** A página está no alcance do filtro (página sem área não entra quando há `areaIds`). */
export function inScope(f: Filter, row: Pick<PageRow, "owner_id" | "area_id">): boolean {
  if (f.all) return true;
  if (f.none) return false;
  if (f.ownerId !== undefined && row.owner_id !== f.ownerId) return false;
  if (f.areaIds !== undefined && (row.area_id === null || !f.areaIds.includes(row.area_id))) return false;
  return true;
}

/** Filtro do `authz` como alcance do repositório (`null` = nada). */
function toScope(f: Filter): PageScope | undefined | null {
  if (f.all) return undefined;
  if (f.none) return null;
  return { ownerId: f.ownerId, areaIds: f.areaIds };
}

function conflict(
  reason:
    | "version_mismatch"
    | "slug_taken"
    | "slug_locked"
    | "is_home"
    | "home_login_only"
    | "rev_mismatch"
    | "review_state",
  message?: string,
): AppError {
  return new AppError("conflict", { reason, ...(message ? { message } : {}) });
}

const versionMismatch = () => conflict("version_mismatch");

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Ganchos padrão: as sessões de `edit-sessions.ts` (T071). O salvamento automático só grava o
 * evento quando abre a sessão (o primeiro da sessão, ou o que nasce por mudança de área, endereço
 * ou "somente com login"); o Salvar manual encerra a sessão da pessoa (`manual_save`).
 */
function defaultSessionHooks(ctx: CoreContext): PageEditSessionHooks {
  const es = () => siteInternals(ctx).editSessions;
  return {
    onSave(info) {
      const target = { kind: "page", id: info.pageId } as const;
      if (!info.autosave) {
        es().closeForUser(target, info.userId, "manual_save");
        return { audit: true, campos: info.metadataChanged };
      }
      const s = es().track(target, info.userId, info.rev, info.metadataChanged);
      return { audit: s.opened, sessao: s.sessao, campos: s.opened && info.metadataChanged };
    },
    closeAll(pageId, reason) {
      es().closeAll({ kind: "page", id: pageId }, reason);
    },
  };
}

// ------------------------------------------------------------------ serviço

export interface PagesServiceOptions {
  sessions?: PageEditSessionHooks;
}

export function createPagesService(ctx: CoreContext, opts: PagesServiceOptions = {}) {
  const { repo, content } = siteInternals(ctx);
  const sessions = opts.sessions ?? defaultSessionHooks(ctx);
  const access = () => ctx.service<AccessService>("access");
  const now = () => ctx.clock().toISOString();

  // ---------------------------------------------------------------- apoio

  function audit(actor: Actor, action: string, itemId: number, summary: Record<string, unknown>): void {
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

  /** `403` auditado (`denied`) com a ação do recurso, como a guarda gravaria. */
  function deny(actor: Actor, action: Action, itemId?: number, message?: string): AppError {
    ctx.audit.record({
      userId: actor.user.id,
      username: actor.user.username,
      action: `${RESOURCE}.${action}`,
      resource: RESOURCE,
      outcome: "denied",
      ...(itemId !== undefined ? { itemId: String(itemId) } : {}),
      summary: { motivo: message ?? "fora do alcance" },
      ...(actor.ip ? { ip: actor.ip } : {}),
    });
    return new AppError("forbidden", { audited: true, ...(message ? { message } : {}) });
  }

  function filter(actor: Actor, action: Action): Promise<Filter> {
    return ctx.authz.filter(actor.user, RESOURCE, action);
  }

  /** Página visível para `view`; senão `404`. */
  async function loadVisible(actor: Actor, id: number): Promise<PageRow> {
    const row = Number.isSafeInteger(id) && id > 0 ? repo.page(id) : undefined;
    if (!row || !inScope(await filter(actor, "view"), row)) {
      throw new AppError("not_found", { message: NOT_FOUND });
    }
    return row;
  }

  /**
   * Página no alcance da ação de escrita. Fora dele: `403` auditado se a pessoa vê a página
   * (`view`), senão `404` (não revela que existe).
   */
  async function loadFor(actor: Actor, id: number, action: Action): Promise<PageRow> {
    const row = Number.isSafeInteger(id) && id > 0 ? repo.page(id) : undefined;
    if (!row) throw new AppError("not_found", { message: NOT_FOUND });
    if (inScope(await filter(actor, action), row)) return row;
    if (!inScope(await filter(actor, "view"), row)) throw new AppError("not_found", { message: NOT_FOUND });
    throw deny(actor, action, id);
  }

  /**
   * Área de destino (criar ou mover): existente e ativa, e dentro das áreas do perfil quando o
   * alcance é restrito a áreas. Sem área num perfil restrito: `400` pedindo uma das áreas.
   */
  function checkTargetArea(actor: Actor, f: Filter, areaId: number | null, action: Action, itemId?: number) {
    if (
      areaId !== null &&
      !access()
        .listActiveAreas()
        .some((a) => a.id === areaId)
    ) {
      throw new AppError("validation", { fields: { areaId: AREA_UNKNOWN } });
    }
    if (f.all) return;
    if (f.none) throw deny(actor, action, itemId);
    if (f.areaIds !== undefined) {
      if (areaId === null) throw new AppError("validation", { fields: { areaId: AREA_REQUIRED } });
      if (!f.areaIds.includes(areaId)) throw deny(actor, action, itemId, "Área fora do seu alcance.");
    }
  }

  /** Endereço válido, não reservado e livre (`exceptId` = a própria página). */
  function checkSlugFree(slug: string, exceptId?: number): void {
    const check = checkSlug(slug);
    if (check === "slug_reserved") {
      throw new AppError("validation", { reason: "slug_reserved", fields: { slug: slugMessage(check) } });
    }
    if (check !== "ok") throw new AppError("validation", { fields: { slug: slugMessage(check) } });
    if (repo.slugTaken(slug, exceptId)) {
      throw conflict("slug_taken", "Já existe uma página com esse endereço.");
    }
  }

  /** O `UNIQUE(slug)` como última barreira (corrida entre duas criações). */
  function uniqueSlug<T>(fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      if (String(e).includes("UNIQUE") && String(e).includes("slug")) {
        throw conflict("slug_taken", "Já existe uma página com esse endereço.");
      }
      throw e;
    }
  }

  /** Tema publicado atual (`versionId` 0 = semente, se não houver versão legível). */
  function currentTheme(): ThemeRef {
    const row = repo.liveGlobal("theme");
    if (row) {
      const parsed = themeDocSchema.safeParse(parseJson(row.doc));
      if (parsed.success) return { versionId: row.id, doc: parsed.data };
    }
    return { versionId: 0, doc: THEME_SEED };
  }

  function contentError(failure: ContentFailure, themeVersionId?: number): SiteContentError {
    const theme = currentTheme();
    return new SiteContentError(
      failure,
      themeVersionId !== undefined && themeVersionId !== theme.versionId ? theme : undefined,
    );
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

  function names(ids: Array<number | null | undefined>): (id: number | null | undefined) => UserRef | null {
    const list = [...new Set(ids.filter((x): x is number => typeof x === "number"))];
    const map = list.length > 0 ? access().displayNames(list) : new Map<number, string>();
    return (id) => {
      if (typeof id !== "number") return null;
      const displayName = map.get(id);
      return displayName === undefined ? null : { id, displayName };
    };
  }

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

  function pageIdsOf(doc: Pick<Doc, "nodes">): number[] {
    const ids: number[] = [];
    for (const { link } of docLinks(doc)) if (link.kind === "page") ids.push(link.pageId);
    return ids;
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

  function toListItem(
    row: Omit<PageRow, "draft_doc"> & { live_number?: number | null },
    owner: UserRef | null,
  ): PageListItem {
    return {
      id: row.id,
      slug: row.slug,
      title: row.draft_title,
      status: pageStatus(row),
      review: row.review_state,
      isHome: row.is_home === 1,
      loginOnly: row.draft_login_only === 1,
      areaId: row.area_id,
      owner,
      updatedAt: row.updated_at,
      publishedAt: row.published_at,
      liveVersion: row.live_number ?? null,
    };
  }

  function liveNumber(row: PageRow): number | null {
    if (row.live_version_id === null) return null;
    return repo.pageVersionById(row.live_version_id)?.number ?? null;
  }

  // ---------------------------------------------------------------- leitura

  /** `GET /site/pages`: `review=pending` usa o alcance de `publish` (FR-020a). */
  async function list(actor: Actor, q: PageListQuery) {
    const f = await filter(actor, q.review === "pending" ? "publish" : "view");
    const scope = toScope(f);
    if (scope === null) return { items: [] as PageListItem[], page: q.page, pageSize: q.pageSize, total: 0 };
    const { rows, total } = repo.listPages({
      q: q.q,
      status: q.status,
      review: q.review,
      areaId: q.areaId,
      scope,
      limit: q.pageSize,
      offset: (q.page - 1) * q.pageSize,
    });
    const owner = names(rows.map((r) => r.owner_id));
    return {
      items: rows.map((r) => toListItem(r, owner(r.owner_id))),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  /** `GET /site/pages/review-count`: páginas em revisão que a pessoa pode publicar. */
  async function reviewCount(actor: Actor): Promise<{ pending: number }> {
    const scope = toScope(await filter(actor, "publish"));
    return { pending: scope === null ? 0 : repo.countPending(scope) };
  }

  /** `GET /site/pages/:id`: rascunho migrado e resolvido, avisos e tema publicado. */
  async function get(actor: Actor, id: number): Promise<PageDetail> {
    const row = await loadVisible(actor, id);
    const read = content.readForEdit(row.draft_doc);
    if (!read.ok) throw new SiteContentError(read);
    const checked = validateDoc(read.doc, { scope: "page", level: "draft", imageExists });
    const doc = (checked.ok ? checked.doc : read.doc) as Doc;
    const warnings: PageWarning[] = [
      ...(checked.ok ? checked.warnings : []),
      ...linkWarnings(doc, row.draft_login_only === 1),
    ];
    const live = row.live_version_id === null ? undefined : repo.pageVersionById(row.live_version_id);
    const user = names([
      row.owner_id,
      row.updated_by,
      row.published_by,
      row.submitted_by,
      row.reviewed_by,
      live?.created_by,
    ]);
    const review: PageDetail["review"] = { state: row.review_state };
    if (row.review_state === "returned" && row.review_comment !== null) review.comment = row.review_comment;
    if (row.submitted_at !== null) {
      review.submittedBy = user(row.submitted_by);
      review.submittedAt = row.submitted_at;
    }
    if (row.reviewed_at !== null) {
      review.reviewedBy = user(row.reviewed_by);
      review.reviewedAt = row.reviewed_at;
    }
    return {
      id: row.id,
      slug: row.slug,
      slugLocked: row.first_published_at !== null,
      isHome: row.is_home === 1,
      status: pageStatus(row),
      areaId: row.area_id,
      owner: user(row.owner_id),
      draft: {
        title: row.draft_title,
        loginOnly: row.draft_login_only === 1,
        doc: content.resolveDoc(doc, resolver(pageIdsOf(doc), "login")),
        rev: row.draft_rev,
        savedAt: row.updated_at,
        savedBy: user(row.updated_by),
      },
      live: live
        ? {
            number: live.number,
            rev: live.rev,
            title: live.title,
            loginOnly: live.login_only === 1,
            publishedAt: row.published_at,
            publishedBy: user(row.published_by),
          }
        : null,
      review,
      warnings,
      theme: currentTheme(),
      version: row.version,
    };
  }

  /**
   * `GET /site/pages/:id/refs` (FR-024a): quem aponta para a página em rascunhos e versões
   * publicadas. Páginas de origem fora do alcance de quem pede só entram em `hidden.pages`.
   */
  async function refs(actor: Actor, id: number) {
    await loadVisible(actor, id);
    const f = await filter(actor, "view");
    type Item = {
      kind: "page" | "nav" | "header" | "footer";
      id?: number;
      title?: string;
      where: "draft" | "live";
      count: number;
    };
    const incoming: Item[] = [];
    const hiddenPages = new Set<number>();
    let total = 0;
    for (const r of repo.incomingPageRefs(id)) {
      total += 1;
      if (r.kind === "page") {
        if (r.page_id === null) continue;
        if (!inScope(f, { owner_id: r.owner_id, area_id: r.area_id })) {
          hiddenPages.add(r.page_id);
          continue;
        }
        incoming.push({ kind: "page", id: r.page_id, title: r.title ?? "", where: r.where, count: 1 });
      } else {
        incoming.push({ kind: r.kind, where: r.where, count: 1 });
      }
    }
    return { total, incoming, hidden: { pages: hiddenPages.size } };
  }

  /** `GET /site/slug-available`. */
  function slugAvailable(slug: string, exceptId?: number) {
    const check = checkSlug(slug);
    if (check === "slug_reserved") return { available: false, reason: "slug_reserved" as const };
    if (check !== "ok") return { available: false, reason: "format" as const };
    if (repo.slugTaken(slug, exceptId)) return { available: false, reason: "slug_taken" as const };
    return { available: true };
  }

  /** `GET /site/area-options`: áreas ativas em que a pessoa pode criar páginas. */
  async function areaOptions(actor: Actor): Promise<{ items: Array<{ id: number; name: string }> }> {
    const f = await filter(actor, "create");
    if (!f.all && f.none) return { items: [] };
    const areas = access().listActiveAreas();
    if (f.all || f.areaIds === undefined) return { items: areas };
    const allowed = new Set(f.areaIds);
    return { items: areas.filter((a) => allowed.has(a.id)) };
  }

  /** `GET /site/page-options`: destinos de links internos entre as páginas visíveis. */
  async function pageOptions(actor: Actor, q?: string) {
    const scope = toScope(await filter(actor, "view"));
    if (scope === null) return { items: [] };
    const { rows } = repo.listPages({ q, scope, limit: 100, offset: 0 });
    return {
      items: rows.map((r) => ({
        id: r.id,
        title: r.draft_title,
        slug: r.slug,
        status: pageStatus(r),
        loginOnly: r.draft_login_only === 1,
      })),
    };
  }

  // ---------------------------------------------------------------- escrita

  /** `POST /site/pages`: em branco ou a partir de um modelo (com ids novos). */
  async function create(actor: Actor, input: PageCreate): Promise<{ id: number; version: number }> {
    const f = await filter(actor, "create");
    if (!f.all && f.none) throw deny(actor, "create");
    const areaId = input.areaId ?? null;
    checkTargetArea(actor, f, areaId, "create");
    checkSlugFree(input.slug);

    let docInput: unknown = { format: 1, scope: "page", types: {}, nodes: [] };
    let modelo: string | undefined;
    if (input.templateId !== undefined) {
      const tpl = repo.template(input.templateId);
      if (!tpl) {
        throw new AppError("not_found", { reason: "template_not_found", message: "Modelo não encontrado." });
      }
      const read = content.readForEdit(tpl.doc);
      if (!read.ok) throw new SiteContentError(read);
      const doc = read.doc as Doc;
      docInput = { ...doc, scope: "page", nodes: cloneWithNewIds(doc.nodes as DocNode[]) };
      modelo = tpl.name;
    }
    const checked = await content.validateDraft(docInput, { scope: "page" });
    if (!checked.ok) throw contentError(checked);

    const at = now();
    return transaction(ctx.db.get(), () => {
      const id = uniqueSlug(() =>
        repo.insertPage(
          {
            slug: input.slug,
            ownerId: actor.user.id,
            areaId,
            title: input.title,
            loginOnly: false,
            doc: JSON.stringify(checked.doc),
            createdFromTemplate: input.templateId ?? null,
          },
          actor.user.id,
          at,
          content.refTargets(checked.doc),
        ),
      );
      audit(actor, "site.page.create", id, { slug: input.slug, ...(modelo ? { modelo } : {}) });
      return { id, version: 1 };
    });
  }

  /**
   * `PUT /site/pages/:id/draft` (manual ou automático, FR-017a). Validação de rascunho com
   * contraste; `slug` só antes da primeira publicação; a inicial nunca "somente com login".
   */
  async function saveDraft(actor: Actor, id: number, input: PageDraft) {
    const row = await loadFor(actor, id, "edit");
    if (row.is_home === 1 && input.loginOnly) {
      throw conflict("home_login_only", "A página inicial não pode ser somente com login.");
    }
    const slug = input.slug !== undefined && input.slug !== row.slug ? input.slug : undefined;
    if (slug !== undefined) {
      if (row.first_published_at !== null) {
        throw conflict("slug_locked", "O endereço não pode mudar depois da primeira publicação.");
      }
      checkSlugFree(slug, row.id);
    }
    const areaId = input.areaId !== undefined && input.areaId !== row.area_id ? input.areaId : undefined;
    if (areaId !== undefined) checkTargetArea(actor, await filter(actor, "edit"), areaId, "edit", id);
    if (row.version !== input.version) throw versionMismatch();

    const checked = await content.validateDraft(input.doc, { scope: "page" });
    if (!checked.ok) throw contentError(checked, input.themeVersionId);

    const autosave = input.autosave === true;
    const at = now();
    const rev = row.draft_rev + 1;
    const loginOnlyChanged = input.loginOnly !== (row.draft_login_only === 1);
    const metadataChanged = slug !== undefined || areaId !== undefined || loginOnlyChanged;
    const campos: Record<string, { de: unknown; para: unknown }> = {};
    if (areaId !== undefined) campos.area = { de: row.area_id, para: areaId };
    if (slug !== undefined) campos.slug = { de: row.slug, para: slug };
    if (loginOnlyChanged) campos.somenteLogin = { de: row.draft_login_only === 1, para: input.loginOnly };
    // no automático, o título só entra quando a sessão nasce por mudança sensível (`withFields`)
    if (input.title !== row.draft_title) campos.titulo = { de: row.draft_title, para: input.title };

    transaction(ctx.db.get(), () => {
      const ok = uniqueSlug(() =>
        repo.updatePageDraft(
          id,
          input.version,
          { title: input.title, slug, loginOnly: input.loginOnly, areaId, doc: JSON.stringify(checked.doc) },
          actor.user.id,
          at,
          content.refTargets(checked.doc),
        ),
      );
      if (!ok) throw versionMismatch();
      const s = sessions.onSave({
        pageId: id,
        userId: actor.user.id,
        autosave,
        rev,
        metadataChanged,
        now: at,
      });
      if (s.audit) {
        const withFields = autosave
          ? s.campos === true && Object.keys(campos).length > 0
          : Object.keys(campos).length > 0;
        audit(actor, "site.page.update", id, {
          slug: slug ?? row.slug,
          rev,
          origem: autosave ? "auto" : "manual",
          ...(autosave && s.sessao ? { sessao: s.sessao } : {}),
          ...(withFields ? { campos } : {}),
        });
      }
    });

    const warnings: PageWarning[] = [...checked.warnings, ...linkWarnings(checked.doc, input.loginOnly)];
    const theme = currentTheme();
    return {
      version: row.version + 1,
      rev,
      savedAt: at,
      warnings,
      ...(input.themeVersionId !== undefined && input.themeVersionId !== theme.versionId ? { theme } : {}),
    };
  }

  /** `POST …/submit`: `pending`, sem comentário; encerra as sessões abertas. */
  async function submit(actor: Actor, id: number, version: number): Promise<{ version: number }> {
    const row = await loadFor(actor, id, "edit");
    if (row.review_state === "pending") throw conflict("review_state", "A página já está em revisão.");
    if (row.version !== version) throw versionMismatch();
    const at = now();
    transaction(ctx.db.get(), () => {
      if (!repo.submitPage(id, version, actor.user.id, at)) throw versionMismatch();
      sessions.closeAll(id, "submit", at);
      audit(actor, "site.page.submit", id, { slug: row.slug, rev: row.draft_rev });
    });
    return { version: version + 1 };
  }

  /** `POST …/return`: devolve com comentário (1–500, conferido pelo Zod e pelo CHECK). */
  async function returnPage(
    actor: Actor,
    id: number,
    comment: string,
    version: number,
  ): Promise<{ version: number }> {
    const row = await loadFor(actor, id, "publish");
    if (row.review_state !== "pending") throw conflict("review_state", "A página não está em revisão.");
    if (row.version !== version) throw versionMismatch();
    const at = now();
    transaction(ctx.db.get(), () => {
      if (!repo.returnPage(id, version, comment, actor.user.id, at)) throw versionMismatch();
      sessions.closeAll(id, "return", at);
      audit(actor, "site.page.return", id, { slug: row.slug, rev: row.draft_rev });
    });
    return { version: version + 1 };
  }

  /** `POST …/publish` (research R13), com as verificações na ordem do data-model. */
  async function publish(
    actor: Actor,
    id: number,
    check: { version: number; draftRev: number },
  ): Promise<{ version: number; liveVersion: number }> {
    const row = await loadFor(actor, id, "publish");
    if (row.draft_rev !== check.draftRev) {
      throw conflict(
        "rev_mismatch",
        "O rascunho mudou desde a pré-visualização. Confira e publique de novo.",
      );
    }
    if (row.version !== check.version) throw versionMismatch();
    const checked = await content.validatePublish(parseJson(row.draft_doc), { scope: "page" });
    if (!checked.ok) throw contentError(checked);
    if (row.is_home === 1 && row.draft_login_only === 1) {
      throw conflict("home_login_only", "A página inicial não pode ser somente com login.");
    }
    const at = now();
    return transaction(ctx.db.get(), () => {
      const r = repo.publishPage(id, check, actor.user.id, at, content.refTargets(checked.doc));
      if (!r.ok) {
        if (r.reason === "rev_mismatch") throw conflict("rev_mismatch");
        if (r.reason === "not_found") throw new AppError("not_found", { message: NOT_FOUND });
        throw versionMismatch();
      }
      sessions.closeAll(id, "publish", at);
      audit(actor, "site.page.publish", id, { slug: row.slug, versao: r.number, rev: row.draft_rev });
      return { version: row.version + 1, liveVersion: r.number };
    });
  }

  /** `POST …/unpublish`: a inicial não sai do ar (`409 is_home`). */
  async function unpublish(actor: Actor, id: number, version: number): Promise<{ version: number }> {
    const row = await loadFor(actor, id, "publish");
    if (row.is_home === 1) throw conflict("is_home", "A página inicial não pode ser despublicada.");
    if (row.live_version_id === null) {
      throw new AppError("conflict", { message: "A página não está publicada." });
    }
    if (row.version !== version) throw versionMismatch();
    const versao = liveNumber(row);
    transaction(ctx.db.get(), () => {
      if (!repo.unpublishPage(id, version)) throw versionMismatch();
      audit(actor, "site.page.unpublish", id, { slug: row.slug, versao });
    });
    return { version: version + 1 };
  }

  /**
   * `POST …/home`: exige `publish` no alvo **e** na inicial atual; o alvo precisa estar publicado
   * e a versão publicada não pode ser "somente com login" (`409 home_login_only`).
   */
  async function setHome(actor: Actor, id: number, version: number): Promise<{ version: number }> {
    const row = await loadFor(actor, id, "publish");
    const current = repo.homePage();
    if (current && current.id !== row.id && !inScope(await filter(actor, "publish"), current)) {
      throw deny(actor, "publish", id, "Sem permissão de publicar a página inicial atual.");
    }
    const live = row.live_version_id === null ? undefined : repo.pageVersionById(row.live_version_id);
    if (!live || live.login_only === 1) {
      throw conflict(
        "home_login_only",
        "A página inicial precisa estar publicada e não pode ser somente com login.",
      );
    }
    if (row.version !== version) throw versionMismatch();
    if (row.is_home === 1) return { version };
    transaction(ctx.db.get(), () => {
      if (!repo.setHome(id, version)) throw versionMismatch();
      audit(actor, "site.page.sethome", id, { slug: row.slug, anterior: current?.slug ?? null });
    });
    return { version: version + 1 };
  }

  /** `DELETE /site/pages/:id`: apaga versões, referências de origem e sessões; a inicial fica. */
  async function remove(actor: Actor, id: number, version: number): Promise<void> {
    const row = await loadFor(actor, id, "delete");
    if (row.is_home === 1) throw conflict("is_home", "A página inicial não pode ser excluída.");
    if (row.version !== version) throw versionMismatch();
    const referencias = repo.incomingPageRefs(id).length;
    const at = now();
    transaction(ctx.db.get(), () => {
      sessions.closeAll(id, "delete", at);
      if (!repo.deletePage(id, version)) throw versionMismatch();
      audit(actor, "site.page.delete", id, { slug: row.slug, referencias });
    });
  }

  // ---------------------------------------------------------------- versões (mínimo da US5)

  /** `GET /site/pages/:id/versions`: da mais nova para a mais antiga, com autor e data. */
  async function versions(actor: Actor, id: number): Promise<{ items: PageVersionItem[] }> {
    const row = await loadVisible(actor, id);
    const list = repo.pageVersions(id);
    const user = names(list.map((v) => v.created_by));
    return {
      items: list.map((v) => ({
        number: v.number,
        title: v.title,
        loginOnly: v.login_only === 1,
        createdAt: v.created_at,
        createdBy: user(v.created_by),
        live: v.id === row.live_version_id,
      })),
    };
  }

  /**
   * `POST /site/pages/:id/versions/:n/restore`: documento, título e "somente com login" da versão
   * n viram o rascunho (a versão nunca é reescrita); `draft_rev + 1`, `pending` → `none`, sessões
   * encerradas com `restore`. O público só muda ao publicar.
   */
  async function restore(
    actor: Actor,
    id: number,
    number: number,
    version: number,
  ): Promise<{ version: number; rev: number }> {
    const row = await loadFor(actor, id, "edit");
    const v = Number.isSafeInteger(number) && number > 0 ? repo.pageVersion(id, number) : undefined;
    if (!v) throw new AppError("not_found", { message: VERSION_NOT_FOUND });
    if (row.version !== version) throw versionMismatch();
    if (row.is_home === 1 && v.login_only === 1) {
      throw conflict("home_login_only", "A página inicial não pode voltar a uma versão somente com login.");
    }
    // migrada ao formato atual e conferida como rascunho, com o contraste do tema publicado atual
    const read = content.readForEdit(v.doc);
    if (!read.ok) throw new SiteContentError(read);
    const checked = await content.validateDraft(read.doc, { scope: "page" });
    if (!checked.ok) throw contentError(checked);
    const doc = read.migrated ? JSON.stringify(checked.doc) : v.doc;
    const at = now();
    const rev = row.draft_rev + 1;
    transaction(ctx.db.get(), () => {
      const ok = repo.updatePageDraft(
        id,
        version,
        { title: v.title, loginOnly: v.login_only === 1, doc },
        actor.user.id,
        at,
        content.refTargets(checked.doc),
      );
      if (!ok) throw versionMismatch();
      sessions.closeAll(id, "restore", at);
      audit(actor, "site.page.restore", id, { slug: row.slug, versaoRestaurada: v.number, rev });
    });
    return { version: version + 1, rev };
  }

  // ---------------------------------------------------------------- pré-visualização

  /**
   * `POST /site/preview` com `target: "page"` (FR-018): valida e resolve o documento como a rota
   * pública resolveria para "visitante sem login" (`as` padrão) ou "visitante com login". Os
   * globais em rascunho só entram com `view` no recurso deles; sem isso, vão os publicados e o
   * aviso `globals_live_only`. Não grava nada.
   */
  async function previewPage(
    actor: Actor & { session: Parameters<Authz["check"]>[0] },
    body: Pick<PreviewBody, "doc" | "globals"> & { as?: PreviewBody["as"] | undefined },
  ): Promise<PreviewResult> {
    await ctx.authz.check(actor.session, RESOURCE, "view", actor.ip);
    const viewer = body.as ?? "anonymous";
    const checked = await content.validateDraft(body.doc);
    if (!checked.ok) throw contentError(checked);
    if (checked.doc.scope !== "page" && checked.doc.scope !== "section") {
      throw new SiteContentError({
        ok: false,
        reason: "content_invalid",
        fields: [{ path: "", message: "Pré-visualize uma página ou uma seção salva." }],
      });
    }
    const warnings: PreviewResult["warnings"] = [...checked.warnings];

    // cada rascunho depende do `view` no recurso dele: o menu não exige `site.layout`
    const wantDraft = body.globals === "draft";
    const canView = async (resource: string) => {
      const f = await ctx.authz.filter(actor.user, resource, "view");
      return f.all || !f.none;
    };
    const navDraft = wantDraft && (await canView("site.navigation"));
    const layoutDraft = wantDraft && (await canView("site.layout"));
    if (wantDraft && !(navDraft && layoutDraft)) {
      warnings.push({
        path: "",
        kind: "globals_live_only",
        message: navDraft
          ? "Cabeçalho, rodapé e tema aparecem como estão publicados."
          : layoutDraft
            ? "O menu aparece como está publicado."
            : "Menu, cabeçalho e rodapé aparecem como estão publicados.",
      });
    }
    const globalDoc = (key: "nav" | "header" | "footer" | "theme"): { id: number; doc: string } | null => {
      if (key === "nav" ? navDraft : layoutDraft) {
        const g = repo.global(key);
        return g ? { id: 0, doc: g.draft_doc } : null;
      }
      const live = repo.liveGlobal(key);
      return live ? { id: live.id, doc: live.doc } : null;
    };

    const navRaw = globalDoc("nav");
    const navParsed = navRaw ? navDocSchema.safeParse(parseJson(navRaw.doc)) : null;
    const navDoc: NavDoc = navParsed?.success ? navParsed.data : { v: 1, items: [] };
    const headerRaw = globalDoc("header");
    const footerRaw = globalDoc("footer");
    const header = content.readForDisplay(headerRaw?.doc ?? null, {
      kind: "header",
      id: headerRaw?.id ?? 0,
      scope: "header",
    });
    const footer = content.readForDisplay(footerRaw?.doc ?? null, {
      kind: "footer",
      id: footerRaw?.id ?? 0,
      scope: "footer",
    });
    const themeRaw = globalDoc("theme");
    const themeParsed = themeRaw ? themeDocSchema.safeParse(parseJson(themeRaw.doc)) : null;
    const theme = themeParsed?.success ? themeParsed.data : THEME_SEED;

    const r = resolver(
      [...pageIdsOf(checked.doc), ...pageIdsOf(header), ...pageIdsOf(footer), ...navPageIds(navDoc)],
      viewer,
    );
    return {
      doc: content.resolveDoc(checked.doc, r),
      nav: toPublicNav(navDoc, (pid) => r.page(pid)),
      header: content.resolveDoc(header, r),
      footer: content.resolveDoc(footer, r),
      theme,
      warnings,
    };
  }

  return {
    list,
    reviewCount,
    get,
    refs,
    slugAvailable,
    areaOptions,
    pageOptions,
    create,
    saveDraft,
    submit,
    return: returnPage,
    publish,
    unpublish,
    setHome,
    delete: remove,
    versions,
    restore,
    previewPage,
  };
}

export type PagesService = ReturnType<typeof createPagesService>;
