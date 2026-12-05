import type { DatabaseSync, SQLInputValue, StatementSync } from "node:sqlite";
import type { GlobalKey, PageStatus, ReviewState } from "@nexhub/shared/schemas/site";
import { transaction } from "../../core/db/connection.ts";

/**
 * Repositório do módulo `site` (T036; data-model.md da 002, módulo `site`).
 *
 * - Só consultas parametrizadas. SQL fixo passa por `cached` (consultas preparadas reaproveitadas,
 *   `DbHandle.prepare`); as listas com filtros variáveis preparam a cada chamada.
 * - A situação da página é derivada das colunas (data-model.md, "Situação da página"; research
 *   R13): não existe coluna `status`. `pageStatus()` e `STATUS_SQL` são a única tradução.
 * - Toda gravação de documento recebe as referências já calculadas (`content.ts`, T038) e grava
 *   `site_refs` na **mesma transação** (invariante 7). Chamada dentro de outra transação, vira
 *   SAVEPOINT (`transaction()` do núcleo).
 * - Os documentos chegam e saem como texto JSON: validação, migração ao ler e resolução ficam em
 *   `content.ts`; o tamanho e o `json_valid` também são barrados pelos CHECK da migração 001.
 * - Escritas com controle otimista devolvem `false` (ou um motivo) quando o `version` não bate:
 *   nada é gravado e o serviço responde `409 version_mismatch` (FR-022).
 * - Usuários e áreas são valores simples (Constituição III): nomes vêm de `ctx.service("access")`.
 */

// ------------------------------------------------------------------ tipos das linhas

export interface PageRow {
  id: number;
  slug: string;
  is_home: 0 | 1;
  owner_id: number | null;
  area_id: number | null;
  draft_title: string;
  draft_login_only: 0 | 1;
  draft_doc: string;
  draft_rev: number;
  live_version_id: number | null;
  live_rev: number | null;
  first_published_at: string | null;
  review_state: ReviewState;
  review_comment: string | null;
  submitted_by: number | null;
  submitted_at: string | null;
  reviewed_by: number | null;
  reviewed_at: string | null;
  version: number;
  created_by: number | null;
  created_at: string;
  created_from_template: number | null;
  updated_by: number | null;
  updated_at: string;
  published_by: number | null;
  published_at: string | null;
}

/** Linha da lista de páginas: sem o documento (pode ter até 1 MiB). */
export type PageListRow = Omit<PageRow, "draft_doc"> & { live_number: number | null };

export interface PageVersionRow {
  id: number;
  page_id: number;
  number: number;
  title: string;
  login_only: 0 | 1;
  doc: string;
  rev: number;
  created_by: number | null;
  created_at: string;
}

/** Item do histórico: sem o documento. */
export type PageVersionMeta = Omit<PageVersionRow, "doc">;

/** Página publicada com a versão exibida ao público (o site público lê só a versão). */
export interface LivePageRow {
  id: number;
  slug: string;
  is_home: 0 | 1;
  area_id: number | null;
  owner_id: number | null;
  version_id: number;
  number: number;
  title: string;
  login_only: 0 | 1;
  doc: string;
  rev: number;
  published_at: string | null;
}

export interface GlobalRow {
  key: GlobalKey;
  draft_doc: string;
  draft_rev: number;
  live_version_id: number | null;
  live_rev: number | null;
  version: number;
  updated_by: number | null;
  updated_at: string;
  published_by: number | null;
  published_at: string | null;
}

export interface GlobalVersionRow {
  id: number;
  key: GlobalKey;
  number: number;
  doc: string;
  rev: number;
  created_by: number | null;
  created_at: string;
}

export type GlobalVersionMeta = Omit<GlobalVersionRow, "doc">;

export interface SectionRow {
  id: number;
  name: string;
  description: string | null;
  owner_id: number | null;
  shared: 0 | 1;
  doc: string;
  version: number;
  created_at: string;
  updated_by: number | null;
  updated_at: string;
}

export type SectionMeta = Omit<SectionRow, "doc">;

export interface TemplateRow {
  id: number;
  name: string;
  description: string | null;
  doc: string;
  position: number;
  version: number;
  created_by: number | null;
  created_at: string;
  updated_by: number | null;
  updated_at: string;
}

export type TemplateMeta = Omit<TemplateRow, "doc">;

// ------------------------------------------------------------------ referências

/** data-model.md `site_refs.source_kind`. */
export type RefSourceKind =
  | "page_draft"
  | "page_version"
  | "global_draft"
  | "global_version"
  | "section"
  | "template";

/** Chave dos globais que podem referenciar (o tema não referencia páginas nem imagens). */
export type RefGlobalKey = "nav" | "header" | "footer";

/**
 * Origem de um conjunto de referências (data-model.md `site_refs.source_kind`, `source_id` e
 * `source_key`). Rascunho de global: `id` 0; versão de global: id da versão.
 */
export type RefSource =
  | { kind: "page_draft"; id: number }
  | { kind: "page_version"; id: number }
  | { kind: "global_draft"; key: RefGlobalKey }
  | { kind: "global_version"; id: number; key: RefGlobalKey }
  | { kind: "section"; id: number }
  | { kind: "template"; id: number };

/** Destino (data-model.md `site_refs.target_kind` e `site_refs.target_id`). */
export interface RefTarget {
  kind: "page" | "image";
  id: number;
}

/** Linha de `site_refs` como gravada. */
export interface RefRow {
  source_kind: RefSourceKind;
  source_id: number;
  source_key: "" | RefGlobalKey;
  target_kind: "page" | "image";
  target_id: number;
}

/**
 * Quem aponta para uma página, só em rascunhos e versões publicadas (o histórico não conta;
 * contracts/api.md, `GET /site/pages/:id/refs`). Para páginas de origem, `owner_id` e `area_id`
 * servem ao filtro de alcance do serviço.
 */
export interface IncomingPageRef {
  kind: "page" | RefGlobalKey;
  where: "draft" | "live";
  page_id: number | null;
  title: string | null;
  owner_id: number | null;
  area_id: number | null;
}

/** Classe de acesso de uma imagem pelo uso (research R12). */
export type ImageAccessClass = "public" | "restricted" | "internal";

// ------------------------------------------------------------------ situação da página

/**
 * Condições SQL de cada situação (data-model.md, "Situação da página"). Texto fixo, sem valores:
 * pode entrar no `WHERE` montado pelas listas.
 */
export const STATUS_SQL: Readonly<Record<PageStatus, string>> = Object.freeze({
  draft: "(p.live_version_id IS NULL AND p.first_published_at IS NULL)",
  published: "(p.live_version_id IS NOT NULL AND p.draft_rev = p.live_rev)",
  changed: "(p.live_version_id IS NOT NULL AND p.draft_rev > p.live_rev)",
  unpublished: "(p.live_version_id IS NULL AND p.first_published_at IS NOT NULL)",
});

/** Situação derivada (a revisão é um eixo à parte: `review_state`). */
export function pageStatus(
  row: Pick<PageRow, "live_version_id" | "first_published_at" | "draft_rev" | "live_rev">,
): PageStatus {
  if (row.live_version_id === null) return row.first_published_at === null ? "draft" : "unpublished";
  return row.live_rev !== null && row.draft_rev > row.live_rev ? "changed" : "published";
}

// ------------------------------------------------------------------ entradas

/**
 * Alcance de leitura vindo de `authz.filter` (`{ all }` | `{ ownerId?, areaIds? }`). Página sem
 * área não entra quando há `areaIds` (research R14). `none` deve ser tratado antes pelo serviço.
 */
export interface PageScope {
  ownerId?: number | undefined;
  areaIds?: readonly number[] | undefined;
}

export interface PageFilter {
  q?: string | undefined;
  status?: PageStatus | undefined;
  review?: ReviewState | undefined;
  areaId?: number | undefined;
  scope?: PageScope | undefined;
  limit: number;
  offset: number;
}

export interface NewPage {
  slug: string;
  ownerId: number | null;
  areaId: number | null;
  title: string;
  loginOnly: boolean;
  doc: string;
  createdFromTemplate: number | null;
}

/** Rascunho da página (salvar manual/automático e restaurar uma versão). */
export interface PageDraftChanges {
  title: string;
  /** Omitido = não muda (o gatilho `site_pages_slug_locked` barra a troca depois de publicada). */
  slug?: string | undefined;
  loginOnly: boolean;
  /** Omitido = não muda. */
  areaId?: number | null | undefined;
  doc: string;
}

export interface PublishCheck {
  version: number;
  draftRev: number;
}

export type PublishResult =
  | { ok: true; versionId: number; number: number; pruned: number }
  | { ok: false; reason: "not_found" | "rev_mismatch" | "version_mismatch" };

export interface NewSection {
  name: string;
  description: string | null;
  ownerId: number | null;
  shared: boolean;
  doc: string;
}

export interface SectionChanges {
  name?: string | undefined;
  description?: string | null | undefined;
  shared?: boolean | undefined;
  doc?: string | undefined;
}

export interface NewTemplate {
  name: string;
  description: string | null;
  doc: string;
  position: number;
}

export interface TemplateChanges {
  name?: string | undefined;
  description?: string | null | undefined;
  doc?: string | undefined;
  position?: number | undefined;
}

/** Retenção do histórico (FR-021): no máximo 50 versões por página e por global. */
export const VERSION_RETENTION = 50;

const PAGE_LIST_COLUMNS = `p.id, p.slug, p.is_home, p.owner_id, p.area_id, p.draft_title, p.draft_login_only,
  p.draft_rev, p.live_version_id, p.live_rev, p.first_published_at, p.review_state, p.review_comment,
  p.submitted_by, p.submitted_at, p.reviewed_by, p.reviewed_at, p.version, p.created_by, p.created_at,
  p.created_from_template, p.updated_by, p.updated_at, p.published_by, p.published_at`;

const VERSION_META_COLUMNS = "id, page_id, number, title, login_only, rev, created_by, created_at";
const GLOBAL_VERSION_META_COLUMNS = "id, key, number, rev, created_by, created_at";
const SECTION_META_COLUMNS =
  "id, name, description, owner_id, shared, version, created_at, updated_by, updated_at";
const TEMPLATE_META_COLUMNS =
  "id, name, description, position, version, created_by, created_at, updated_by, updated_at";

/** Busca por trecho: escapa os curingas do LIKE (`!` é o caractere de escape). */
function likePattern(q: string): string {
  return `%${q.replace(/[!%_]/g, (m) => `!${m}`)}%`;
}

function sourceColumns(s: RefSource): [RefSourceKind, number, "" | RefGlobalKey] {
  switch (s.kind) {
    case "global_draft":
      return [s.kind, 0, s.key];
    case "global_version":
      return [s.kind, s.id, s.key];
    default:
      return [s.kind, s.id, ""];
  }
}

function isPositiveInt(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0;
}

/** Remove destinos repetidos (a PK de `site_refs` não aceita duplicata) e recusa ids inválidos. */
function uniqueTargets(targets: readonly RefTarget[]): RefTarget[] {
  const seen = new Set<string>();
  const out: RefTarget[] = [];
  for (const t of targets) {
    if ((t.kind !== "page" && t.kind !== "image") || !isPositiveInt(t.id)) {
      throw new Error("site_refs: destino inválido");
    }
    const k = `${t.kind}:${t.id}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push({ kind: t.kind, id: t.id });
    }
  }
  return out;
}

/** Monta o `WHERE` do alcance (`authz.filter`) sobre o alias `p`. */
function scopeWhere(scope: PageScope | undefined, where: string[], params: SQLInputValue[]): void {
  if (!scope) return;
  if (scope.ownerId !== undefined) {
    where.push("p.owner_id = ?");
    params.push(scope.ownerId);
  }
  if (scope.areaIds !== undefined) {
    if (scope.areaIds.length === 0) {
      where.push("0");
    } else {
      where.push(`p.area_id IN (${scope.areaIds.map(() => "?").join(", ")})`);
      params.push(...scope.areaIds);
    }
  }
}

/**
 * `cached`: consultas preparadas reaproveitadas (`DbHandle.prepare`); sem ele, prepara a cada
 * chamada (testes com um `DatabaseSync` solto).
 */
export function createSiteRepo(
  db: () => DatabaseSync,
  cached: (sql: string) => StatementSync = (sql) => db().prepare(sql),
) {
  // ---------------------------------------------------------------- referências (internas)

  function deleteRefs(source: RefSource): void {
    const [kind, id, key] = sourceColumns(source);
    cached("DELETE FROM site_refs WHERE source_kind = ? AND source_id = ? AND source_key = ?").run(
      kind,
      id,
      key,
    );
  }

  function writeRefs(source: RefSource, targets: readonly RefTarget[]): void {
    const list = uniqueTargets(targets);
    deleteRefs(source);
    if (list.length === 0) return;
    const [kind, id, key] = sourceColumns(source);
    const ins = cached(
      "INSERT INTO site_refs (source_kind, source_id, source_key, target_kind, target_id) VALUES (?, ?, ?, ?, ?)",
    );
    for (const t of list) ins.run(kind, id, key, t.kind, t.id);
  }

  /** Apaga as versões de página com `number ≤ n − 50` e as referências delas. */
  function prunePageVersions(pageId: number, latest: number): number {
    const limit = latest - VERSION_RETENTION;
    if (limit < 1) return 0;
    cached(
      `DELETE FROM site_refs WHERE source_kind = 'page_version' AND source_key = ''
         AND source_id IN (SELECT id FROM site_page_versions WHERE page_id = ? AND number <= ?)`,
    ).run(pageId, limit);
    return Number(
      cached("DELETE FROM site_page_versions WHERE page_id = ? AND number <= ?").run(pageId, limit).changes,
    );
  }

  function pruneGlobalVersions(key: GlobalKey, latest: number): number {
    const limit = latest - VERSION_RETENTION;
    if (limit < 1) return 0;
    if (key !== "theme") {
      cached(
        `DELETE FROM site_refs WHERE source_kind = 'global_version' AND source_key = ?
           AND source_id IN (SELECT id FROM site_global_versions WHERE key = ? AND number <= ?)`,
      ).run(key, key, limit);
    }
    return Number(
      cached("DELETE FROM site_global_versions WHERE key = ? AND number <= ?").run(key, limit).changes,
    );
  }

  function assertGlobalRefs(key: GlobalKey, refs: readonly RefTarget[]): void {
    if (key === "theme" && refs.length > 0)
      throw new Error("site_refs: o tema não referencia páginas nem imagens");
  }

  return {
    // -------------------------------------------------------------- páginas: leitura

    page(id: number): PageRow | undefined {
      return cached("SELECT * FROM site_pages WHERE id = ?").get(id) as PageRow | undefined;
    },

    pageBySlug(slug: string): PageRow | undefined {
      return cached("SELECT * FROM site_pages WHERE slug = ?").get(slug) as PageRow | undefined;
    },

    homePage(): PageRow | undefined {
      return cached("SELECT * FROM site_pages WHERE is_home = 1").get() as PageRow | undefined;
    },

    /** Endereço em uso por outra página (`exceptId` = a própria, ao editar). */
    slugTaken(slug: string, exceptId?: number): boolean {
      return (
        cached("SELECT 1 AS x FROM site_pages WHERE slug = ? AND id <> ?").get(slug, exceptId ?? 0) !==
        undefined
      );
    },

    /** Lista paginada (contracts/api.md, `GET /site/pages`), da edição mais recente para a mais antiga. */
    listPages(f: PageFilter): { rows: PageListRow[]; total: number } {
      const where: string[] = [];
      const params: SQLInputValue[] = [];
      if (f.q) {
        where.push("(p.draft_title LIKE ? ESCAPE '!' OR p.slug LIKE ? ESCAPE '!')");
        const like = likePattern(f.q);
        params.push(like, like);
      }
      if (f.status) where.push(STATUS_SQL[f.status]);
      if (f.review) {
        where.push("p.review_state = ?");
        params.push(f.review);
      }
      if (f.areaId !== undefined) {
        where.push("p.area_id = ?");
        params.push(f.areaId);
      }
      scopeWhere(f.scope, where, params);
      const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
      const total = (
        db()
          .prepare(`SELECT count(*) AS n FROM site_pages p ${clause}`)
          .get(...params) as { n: number }
      ).n;
      const rows = db()
        .prepare(
          `SELECT ${PAGE_LIST_COLUMNS}, v.number AS live_number
           FROM site_pages p LEFT JOIN site_page_versions v ON v.id = p.live_version_id
           ${clause} ORDER BY p.updated_at DESC, p.id DESC LIMIT ? OFFSET ?`,
        )
        .all(...params, f.limit, f.offset) as unknown as PageListRow[];
      return { rows, total };
    },

    /** Quantas páginas aguardam publicação no alcance (`GET /site/pages/review-count`). */
    countPending(scope?: PageScope): number {
      const where = ["p.review_state = 'pending'"];
      const params: SQLInputValue[] = [];
      scopeWhere(scope, where, params);
      return (
        db()
          .prepare(`SELECT count(*) AS n FROM site_pages p WHERE ${where.join(" AND ")}`)
          .get(...params) as { n: number }
      ).n;
    },

    /** Uso da área pelo módulo (`areaUsage`, data-model.md `site_pages.area_id`). */
    countPagesInArea(areaId: number): number {
      return (cached("SELECT count(*) AS n FROM site_pages WHERE area_id = ?").get(areaId) as { n: number })
        .n;
    },

    /** Demanda de login: existe página publicada com a versão "somente com login". */
    hasLoginOnlyLivePage(): boolean {
      return (
        cached(
          `SELECT 1 AS x FROM site_pages p JOIN site_page_versions v ON v.id = p.live_version_id
           WHERE v.login_only = 1 LIMIT 1`,
        ).get() !== undefined
      );
    },

    /** Versão publicada de uma página pelo endereço; `undefined` = inexistente ou não publicada. */
    livePageBySlug(slug: string): LivePageRow | undefined {
      return cached(
        `SELECT p.id, p.slug, p.is_home, p.area_id, p.owner_id, v.id AS version_id, v.number, v.title,
           v.login_only, v.doc, v.rev, p.published_at
         FROM site_pages p JOIN site_page_versions v ON v.id = p.live_version_id WHERE p.slug = ?`,
      ).get(slug) as LivePageRow | undefined;
    },

    /** Versão publicada da página inicial (sempre existe pela invariante 1). */
    liveHomePage(): LivePageRow | undefined {
      return cached(
        `SELECT p.id, p.slug, p.is_home, p.area_id, p.owner_id, v.id AS version_id, v.number, v.title,
           v.login_only, v.doc, v.rev, p.published_at
         FROM site_pages p JOIN site_page_versions v ON v.id = p.live_version_id WHERE p.is_home = 1`,
      ).get() as LivePageRow | undefined;
    },

    /** Endereço e "somente com login" publicados de várias páginas (resolução de links). */
    livePageLinks(ids: readonly number[]): { id: number; slug: string; login_only: 0 | 1 }[] {
      const list = [...new Set(ids)].filter(isPositiveInt);
      if (list.length === 0) return [];
      return db()
        .prepare(
          `SELECT p.id, p.slug, v.login_only
           FROM site_pages p JOIN site_page_versions v ON v.id = p.live_version_id
           WHERE p.id IN (${list.map(() => "?").join(", ")})`,
        )
        .all(...list) as unknown as { id: number; slug: string; login_only: 0 | 1 }[];
    },

    // -------------------------------------------------------------- páginas: versões

    /** Histórico (FR-021), da mais nova para a mais antiga, sem os documentos. */
    pageVersions(pageId: number): PageVersionMeta[] {
      return cached(
        `SELECT ${VERSION_META_COLUMNS} FROM site_page_versions WHERE page_id = ? ORDER BY number DESC`,
      ).all(pageId) as unknown as PageVersionMeta[];
    },

    pageVersion(pageId: number, number: number): PageVersionRow | undefined {
      return cached("SELECT * FROM site_page_versions WHERE page_id = ? AND number = ?").get(
        pageId,
        number,
      ) as PageVersionRow | undefined;
    },

    /** Pelo id (nome da folha gerada `page-<id>-<hash>.css`). */
    pageVersionById(id: number): PageVersionRow | undefined {
      return cached("SELECT * FROM site_page_versions WHERE id = ?").get(id) as PageVersionRow | undefined;
    },

    // -------------------------------------------------------------- páginas: escrita

    /** Página nova com `draft_rev = 1` e as referências do rascunho, numa transação. */
    insertPage(p: NewPage, by: number | null, now: string, refs: readonly RefTarget[]): number {
      return transaction(db(), () => {
        const res = cached(
          `INSERT INTO site_pages (slug, is_home, owner_id, area_id, draft_title, draft_login_only, draft_doc,
             draft_rev, version, created_by, created_at, created_from_template, updated_by, updated_at)
           VALUES (?, 0, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?)`,
        ).run(
          p.slug,
          p.ownerId,
          p.areaId,
          p.title,
          p.loginOnly ? 1 : 0,
          p.doc,
          by,
          now,
          p.createdFromTemplate,
          by,
          now,
        );
        const id = Number(res.lastInsertRowid);
        writeRefs({ kind: "page_draft", id }, refs);
        return id;
      });
    },

    /**
     * Grava o rascunho (salvar manual ou automático; restaurar a versão n passando título,
     * "somente com login" e documento dela): `draft_rev++`, `version++` e `pending` → `none`.
     * Um comentário de devolução continua (`returned` não muda). Recalcula as referências do
     * rascunho na mesma transação. `false` = página inexistente ou `version` divergente.
     */
    updatePageDraft(
      id: number,
      version: number,
      ch: PageDraftChanges,
      by: number | null,
      now: string,
      refs: readonly RefTarget[],
    ): boolean {
      return transaction(db(), () => {
        const sets = ["draft_title = ?", "draft_login_only = ?", "draft_doc = ?"];
        const params: SQLInputValue[] = [ch.title, ch.loginOnly ? 1 : 0, ch.doc];
        if (ch.slug !== undefined) {
          sets.push("slug = ?");
          params.push(ch.slug);
        }
        if (ch.areaId !== undefined) {
          sets.push("area_id = ?");
          params.push(ch.areaId);
        }
        sets.push(
          "draft_rev = draft_rev + 1",
          "review_state = CASE review_state WHEN 'pending' THEN 'none' ELSE review_state END",
          "updated_by = ?",
          "updated_at = ?",
          "version = version + 1",
        );
        params.push(by, now);
        const res = db()
          .prepare(`UPDATE site_pages SET ${sets.join(", ")} WHERE id = ? AND version = ?`)
          .run(...params, id, version);
        if (res.changes !== 1) return false;
        writeRefs({ kind: "page_draft", id }, refs);
        return true;
      });
    },

    /** Enviar para revisão: `pending`, sem comentário. */
    submitPage(id: number, version: number, by: number, now: string): boolean {
      const res = cached(
        `UPDATE site_pages SET review_state = 'pending', review_comment = NULL, submitted_by = ?, submitted_at = ?,
           version = version + 1
         WHERE id = ? AND version = ?`,
      ).run(by, now, id, version);
      return res.changes === 1;
    },

    /** Devolver com comentário (1–500, conferido pelo Zod e pelo CHECK). */
    returnPage(id: number, version: number, comment: string, by: number, now: string): boolean {
      const res = cached(
        `UPDATE site_pages SET review_state = 'returned', review_comment = ?, reviewed_by = ?, reviewed_at = ?,
           version = version + 1
         WHERE id = ? AND version = ?`,
      ).run(comment, by, now, id, version);
      return res.changes === 1;
    },

    /**
     * Publica o rascunho atual numa transação (research R13): confere `draftRev` e depois
     * `version` (nesta ordem); cria a versão n+1 com título, "somente com login" e documento do
     * rascunho; grava as referências dela (`refs`, as mesmas do rascunho); aponta
     * `live_version_id`; limpa a revisão; poda as versões com `number ≤ n + 1 − 50`. A validação
     * do documento e o contraste ficam antes, no serviço; as sessões de edição, em
     * `edit-sessions.ts`, na mesma transação do chamador.
     */
    publishPage(
      id: number,
      check: PublishCheck,
      by: number | null,
      now: string,
      refs: readonly RefTarget[],
    ): PublishResult {
      return transaction(db(), (): PublishResult => {
        const p = cached(
          "SELECT draft_title, draft_login_only, draft_doc, draft_rev, version FROM site_pages WHERE id = ?",
        ).get(id) as
          | Pick<PageRow, "draft_title" | "draft_login_only" | "draft_doc" | "draft_rev" | "version">
          | undefined;
        if (!p) return { ok: false, reason: "not_found" };
        if (p.draft_rev !== check.draftRev) return { ok: false, reason: "rev_mismatch" };
        if (p.version !== check.version) return { ok: false, reason: "version_mismatch" };
        const number =
          (
            cached("SELECT coalesce(max(number), 0) AS n FROM site_page_versions WHERE page_id = ?").get(
              id,
            ) as {
              n: number;
            }
          ).n + 1;
        const ins = cached(
          `INSERT INTO site_page_versions (page_id, number, title, login_only, doc, rev, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, number, p.draft_title, p.draft_login_only, p.draft_doc, p.draft_rev, by, now);
        const versionId = Number(ins.lastInsertRowid);
        writeRefs({ kind: "page_version", id: versionId }, refs);
        cached(
          `UPDATE site_pages SET live_version_id = ?, live_rev = draft_rev,
             first_published_at = coalesce(first_published_at, ?), published_by = ?, published_at = ?,
             review_state = 'none', review_comment = NULL, version = version + 1
           WHERE id = ?`,
        ).run(versionId, now, by, now, id);
        const pruned = prunePageVersions(id, number);
        return { ok: true, versionId, number, pruned };
      });
    },

    /** Despublica (`first_published_at` fica e o endereço continua travado). Não toca a inicial. */
    unpublishPage(id: number, version: number): boolean {
      const res = cached(
        `UPDATE site_pages SET live_version_id = NULL, live_rev = NULL, version = version + 1
         WHERE id = ? AND version = ? AND is_home = 0 AND live_version_id IS NOT NULL`,
      ).run(id, version);
      return res.changes === 1;
    },

    /**
     * Troca a página inicial numa transação (o índice único parcial exige desmarcar a atual
     * antes). O alvo precisa estar publicado; `false` = alvo inexistente, não publicado ou
     * `version` divergente (nada muda).
     */
    setHome(id: number, version: number): boolean {
      return transaction(db(), () => {
        const target = cached(
          "SELECT is_home FROM site_pages WHERE id = ? AND version = ? AND live_version_id IS NOT NULL",
        ).get(id, version) as { is_home: 0 | 1 } | undefined;
        if (!target) return false;
        if (target.is_home === 1) return true;
        cached("UPDATE site_pages SET is_home = 0, version = version + 1 WHERE is_home = 1").run();
        cached("UPDATE site_pages SET is_home = 1, version = version + 1 WHERE id = ?").run(id);
        return true;
      });
    },

    /**
     * Exclui a página: as referências de origem (rascunho e todas as versões), as sessões de
     * edição e a linha (as versões vão pelo `CASCADE`). As referências de destino ficam e passam a
     * apontar para uma página indisponível. `false` = inexistente, inicial ou `version` divergente.
     */
    deletePage(id: number, version: number): boolean {
      return transaction(db(), () => {
        const row = cached("SELECT 1 AS x FROM site_pages WHERE id = ? AND version = ? AND is_home = 0").get(
          id,
          version,
        );
        if (!row) return false;
        cached(
          `DELETE FROM site_refs WHERE source_key = '' AND (
             (source_kind = 'page_draft' AND source_id = ?)
             OR (source_kind = 'page_version' AND source_id IN (SELECT id FROM site_page_versions WHERE page_id = ?)))`,
        ).run(id, id);
        cached("DELETE FROM site_edit_sessions WHERE target_kind = 'page' AND target_id = ?").run(id);
        cached("DELETE FROM site_pages WHERE id = ?").run(id);
        return true;
      });
    },

    // -------------------------------------------------------------- globais

    global(key: GlobalKey): GlobalRow | undefined {
      return cached("SELECT * FROM site_globals WHERE key = ?").get(key) as GlobalRow | undefined;
    },

    globals(): GlobalRow[] {
      return cached("SELECT * FROM site_globals ORDER BY key").all() as unknown as GlobalRow[];
    },

    globalVersions(key: GlobalKey): GlobalVersionMeta[] {
      return cached(
        `SELECT ${GLOBAL_VERSION_META_COLUMNS} FROM site_global_versions WHERE key = ? ORDER BY number DESC`,
      ).all(key) as unknown as GlobalVersionMeta[];
    },

    globalVersion(key: GlobalKey, number: number): GlobalVersionRow | undefined {
      return cached("SELECT * FROM site_global_versions WHERE key = ? AND number = ?").get(key, number) as
        | GlobalVersionRow
        | undefined;
    },

    /** Pelo id (nome das folhas `header-<id>-…`, `footer-<id>-…`, `theme-<id>-…`). */
    globalVersionById(id: number): GlobalVersionRow | undefined {
      return cached("SELECT * FROM site_global_versions WHERE id = ?").get(id) as
        | GlobalVersionRow
        | undefined;
    },

    /** Versão publicada de um global. */
    liveGlobal(key: GlobalKey): GlobalVersionRow | undefined {
      return cached(
        `SELECT v.* FROM site_globals g JOIN site_global_versions v ON v.id = g.live_version_id WHERE g.key = ?`,
      ).get(key) as GlobalVersionRow | undefined;
    },

    /** Versões publicadas dos quatro globais (`GET /public/chrome`). */
    liveGlobals(): GlobalVersionRow[] {
      return cached(
        "SELECT v.* FROM site_globals g JOIN site_global_versions v ON v.id = g.live_version_id ORDER BY g.key",
      ).all() as unknown as GlobalVersionRow[];
    },

    /**
     * Grava o rascunho de um global (salvar ou restaurar): `draft_rev++`, `version++` e as
     * referências do rascunho (`source_id` 0) na mesma transação. O tema não tem referências.
     */
    updateGlobalDraft(
      key: GlobalKey,
      version: number,
      doc: string,
      by: number | null,
      now: string,
      refs: readonly RefTarget[],
    ): boolean {
      assertGlobalRefs(key, refs);
      return transaction(db(), () => {
        const res = cached(
          `UPDATE site_globals SET draft_doc = ?, draft_rev = draft_rev + 1, updated_by = ?, updated_at = ?,
             version = version + 1
           WHERE key = ? AND version = ?`,
        ).run(doc, by, now, key, version);
        if (res.changes !== 1) return false;
        if (key !== "theme") writeRefs({ kind: "global_draft", key }, refs);
        return true;
      });
    },

    /** Publica o rascunho do global, como `publishPage` (sem revisão). */
    publishGlobal(
      key: GlobalKey,
      check: PublishCheck,
      by: number | null,
      now: string,
      refs: readonly RefTarget[],
    ): PublishResult {
      assertGlobalRefs(key, refs);
      return transaction(db(), (): PublishResult => {
        const g = cached("SELECT draft_doc, draft_rev, version FROM site_globals WHERE key = ?").get(key) as
          | Pick<GlobalRow, "draft_doc" | "draft_rev" | "version">
          | undefined;
        if (!g) return { ok: false, reason: "not_found" };
        if (g.draft_rev !== check.draftRev) return { ok: false, reason: "rev_mismatch" };
        if (g.version !== check.version) return { ok: false, reason: "version_mismatch" };
        const number =
          (
            cached("SELECT coalesce(max(number), 0) AS n FROM site_global_versions WHERE key = ?").get(
              key,
            ) as {
              n: number;
            }
          ).n + 1;
        const ins = cached(
          `INSERT INTO site_global_versions (key, number, doc, rev, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(key, number, g.draft_doc, g.draft_rev, by, now);
        const versionId = Number(ins.lastInsertRowid);
        if (key !== "theme") writeRefs({ kind: "global_version", id: versionId, key }, refs);
        cached(
          `UPDATE site_globals SET live_version_id = ?, live_rev = draft_rev, published_by = ?, published_at = ?,
             version = version + 1
           WHERE key = ?`,
        ).run(versionId, by, now, key);
        const pruned = pruneGlobalVersions(key, number);
        return { ok: true, versionId, number, pruned };
      });
    },

    // -------------------------------------------------------------- seções salvas

    section(id: number): SectionRow | undefined {
      return cached("SELECT * FROM site_sections WHERE id = ?").get(id) as SectionRow | undefined;
    },

    /** Seções visíveis a uma pessoa: as pessoais dela e as compartilhadas (sem os documentos). */
    listSections(ownerId: number): SectionMeta[] {
      return cached(
        `SELECT ${SECTION_META_COLUMNS} FROM site_sections
         WHERE shared = 1 OR owner_id = ? ORDER BY shared, name COLLATE NOCASE, id`,
      ).all(ownerId) as unknown as SectionMeta[];
    },

    /** Contagens para `limit_reached`: pessoais da pessoa, pessoais no total e compartilhadas. */
    countSections(ownerId: number): { own: number; personal: number; shared: number } {
      return cached(
        `SELECT
           coalesce(sum(shared = 0 AND owner_id = ?), 0) AS own,
           coalesce(sum(shared = 0), 0) AS personal,
           coalesce(sum(shared = 1), 0) AS shared
         FROM site_sections`,
      ).get(ownerId) as { own: number; personal: number; shared: number };
    },

    insertSection(s: NewSection, by: number | null, now: string, refs: readonly RefTarget[]): number {
      return transaction(db(), () => {
        const res = cached(
          `INSERT INTO site_sections (name, description, owner_id, shared, doc, version, created_at, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        ).run(s.name, s.description, s.ownerId, s.shared ? 1 : 0, s.doc, now, by, now);
        const id = Number(res.lastInsertRowid);
        writeRefs({ kind: "section", id }, refs);
        return id;
      });
    },

    /** `refs` só quando o documento muda (obrigatório nesse caso). */
    updateSection(
      id: number,
      version: number,
      ch: SectionChanges,
      by: number | null,
      now: string,
      refs?: readonly RefTarget[],
    ): boolean {
      if (ch.doc !== undefined && refs === undefined) throw new Error("site_refs: documento sem referências");
      return transaction(db(), () => {
        const sets: string[] = [];
        const params: SQLInputValue[] = [];
        if (ch.name !== undefined) {
          sets.push("name = ?");
          params.push(ch.name);
        }
        if (ch.description !== undefined) {
          sets.push("description = ?");
          params.push(ch.description);
        }
        if (ch.shared !== undefined) {
          sets.push("shared = ?");
          params.push(ch.shared ? 1 : 0);
        }
        if (ch.doc !== undefined) {
          sets.push("doc = ?");
          params.push(ch.doc);
        }
        sets.push("updated_by = ?", "updated_at = ?", "version = version + 1");
        params.push(by, now);
        const res = db()
          .prepare(`UPDATE site_sections SET ${sets.join(", ")} WHERE id = ? AND version = ?`)
          .run(...params, id, version);
        if (res.changes !== 1) return false;
        if (refs !== undefined) writeRefs({ kind: "section", id }, refs);
        return true;
      });
    },

    deleteSection(id: number, version: number): boolean {
      return transaction(db(), () => {
        const res = cached("DELETE FROM site_sections WHERE id = ? AND version = ?").run(id, version);
        if (res.changes !== 1) return false;
        deleteRefs({ kind: "section", id });
        return true;
      });
    },

    // -------------------------------------------------------------- modelos de página

    template(id: number): TemplateRow | undefined {
      return cached("SELECT * FROM site_templates WHERE id = ?").get(id) as TemplateRow | undefined;
    },

    /** Lista "Nova página", na ordem de `position` (sem os documentos). */
    listTemplates(): TemplateMeta[] {
      return cached(
        `SELECT ${TEMPLATE_META_COLUMNS} FROM site_templates ORDER BY position, name COLLATE NOCASE, id`,
      ).all() as unknown as TemplateMeta[];
    },

    countTemplates(): number {
      return (cached("SELECT count(*) AS n FROM site_templates").get() as { n: number }).n;
    },

    /** Nome em uso, sem diferenciar maiúsculas (a coluna é `COLLATE NOCASE`): `409 name_taken`. */
    templateNameTaken(name: string, exceptId?: number): boolean {
      return (
        cached("SELECT 1 AS x FROM site_templates WHERE name = ? AND id <> ?").get(name, exceptId ?? 0) !==
        undefined
      );
    },

    insertTemplate(t: NewTemplate, by: number | null, now: string, refs: readonly RefTarget[]): number {
      return transaction(db(), () => {
        const res = cached(
          `INSERT INTO site_templates (name, description, doc, position, version, created_by, created_at, updated_by, updated_at)
           VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        ).run(t.name, t.description, t.doc, t.position, by, now, by, now);
        const id = Number(res.lastInsertRowid);
        writeRefs({ kind: "template", id }, refs);
        return id;
      });
    },

    /** `refs` só quando o documento muda (obrigatório nesse caso). */
    updateTemplate(
      id: number,
      version: number,
      ch: TemplateChanges,
      by: number | null,
      now: string,
      refs?: readonly RefTarget[],
    ): boolean {
      if (ch.doc !== undefined && refs === undefined) throw new Error("site_refs: documento sem referências");
      return transaction(db(), () => {
        const sets: string[] = [];
        const params: SQLInputValue[] = [];
        if (ch.name !== undefined) {
          sets.push("name = ?");
          params.push(ch.name);
        }
        if (ch.description !== undefined) {
          sets.push("description = ?");
          params.push(ch.description);
        }
        if (ch.doc !== undefined) {
          sets.push("doc = ?");
          params.push(ch.doc);
        }
        if (ch.position !== undefined) {
          sets.push("position = ?");
          params.push(ch.position);
        }
        sets.push("updated_by = ?", "updated_at = ?", "version = version + 1");
        params.push(by, now);
        const res = db()
          .prepare(`UPDATE site_templates SET ${sets.join(", ")} WHERE id = ? AND version = ?`)
          .run(...params, id, version);
        if (res.changes !== 1) return false;
        if (refs !== undefined) writeRefs({ kind: "template", id }, refs);
        return true;
      });
    },

    deleteTemplate(id: number, version: number): boolean {
      return transaction(db(), () => {
        const res = cached("DELETE FROM site_templates WHERE id = ? AND version = ?").run(id, version);
        if (res.changes !== 1) return false;
        deleteRefs({ kind: "template", id });
        return true;
      });
    },

    // -------------------------------------------------------------- referências

    /**
     * Substitui as referências de uma origem numa transação (uso direto raro: as gravações acima
     * já chamam). Exposto para reconstruções e testes.
     */
    replaceRefs(source: RefSource, targets: readonly RefTarget[]): void {
      transaction(db(), () => writeRefs(source, targets));
    },

    refsFrom(source: RefSource): RefTarget[] {
      const [kind, id, key] = sourceColumns(source);
      return (
        cached(
          `SELECT target_kind, target_id FROM site_refs WHERE source_kind = ? AND source_id = ? AND source_key = ?
           ORDER BY target_kind, target_id`,
        ).all(kind, id, key) as unknown as { target_kind: "page" | "image"; target_id: number }[]
      ).map((r) => ({ kind: r.target_kind, id: r.target_id }));
    },

    /** Todas as origens que apontam para o destino (inclusive histórico), pelo índice `site_refs_target`. */
    refsTo(target: RefTarget): RefRow[] {
      return cached(
        `SELECT source_kind, source_id, source_key, target_kind, target_id FROM site_refs
         WHERE target_kind = ? AND target_id = ? ORDER BY source_kind, source_key, source_id`,
      ).all(target.kind, target.id) as unknown as RefRow[];
    },

    /** Há alguma referência ao destino (`409 image_in_use`; limpeza das imagens). */
    isReferenced(target: RefTarget): boolean {
      return (
        cached("SELECT 1 AS x FROM site_refs WHERE target_kind = ? AND target_id = ? LIMIT 1").get(
          target.kind,
          target.id,
        ) !== undefined
      );
    },

    /**
     * Quem aponta para a página em rascunhos e versões **publicadas** de páginas, do menu, do
     * cabeçalho e do rodapé (o histórico não conta; FR-024a). Uma página de origem que aponta pelo
     * rascunho e pela versão publicada aparece duas vezes (`draft` e `live`).
     */
    incomingPageRefs(pageId: number): IncomingPageRef[] {
      return cached(
        `SELECT 'page' AS kind, 'draft' AS "where", p.id AS page_id, p.draft_title AS title,
           p.owner_id, p.area_id
         FROM site_refs r JOIN site_pages p ON p.id = r.source_id
         WHERE r.target_kind = 'page' AND r.target_id = ? AND r.source_kind = 'page_draft' AND r.source_key = ''
         UNION ALL
         SELECT 'page', 'live', p.id, v.title, p.owner_id, p.area_id
         FROM site_refs r
           JOIN site_page_versions v ON v.id = r.source_id
           JOIN site_pages p ON p.live_version_id = v.id
         WHERE r.target_kind = 'page' AND r.target_id = ? AND r.source_kind = 'page_version' AND r.source_key = ''
         UNION ALL
         SELECT r.source_key, 'draft', NULL, NULL, NULL, NULL
         FROM site_refs r
         WHERE r.target_kind = 'page' AND r.target_id = ? AND r.source_kind = 'global_draft'
         UNION ALL
         SELECT r.source_key, 'live', NULL, NULL, NULL, NULL
         FROM site_refs r JOIN site_globals g ON g.key = r.source_key AND g.live_version_id = r.source_id
         WHERE r.target_kind = 'page' AND r.target_id = ? AND r.source_kind = 'global_version'
         ORDER BY 1, 2, 3`,
      ).all(pageId, pageId, pageId, pageId) as unknown as IncomingPageRef[];
    },

    /**
     * Classe de acesso da imagem pelo uso (research R12): `public` se referenciada pela versão
     * publicada de uma página sem "somente com login" ou de `header`/`footer`; `restricted` se só
     * pela versão publicada de uma página "somente com login"; `internal` nos demais casos
     * (rascunhos, histórico, seções, modelos ou sem referência).
     */
    imageAccessClass(imageId: number): ImageAccessClass {
      const row = cached(
        `SELECT
           EXISTS (
             SELECT 1 FROM site_refs r
               JOIN site_pages p ON p.live_version_id = r.source_id
               JOIN site_page_versions v ON v.id = p.live_version_id
             WHERE r.target_kind = 'image' AND r.target_id = ?1 AND r.source_kind = 'page_version'
               AND r.source_key = '' AND v.login_only = 0
           ) OR EXISTS (
             SELECT 1 FROM site_refs r
               JOIN site_globals g ON g.key = r.source_key AND g.live_version_id = r.source_id
             WHERE r.target_kind = 'image' AND r.target_id = ?1 AND r.source_kind = 'global_version'
               AND r.source_key IN ('header', 'footer')
           ) AS public,
           EXISTS (
             SELECT 1 FROM site_refs r
               JOIN site_pages p ON p.live_version_id = r.source_id
               JOIN site_page_versions v ON v.id = p.live_version_id
             WHERE r.target_kind = 'image' AND r.target_id = ?1 AND r.source_kind = 'page_version'
               AND r.source_key = '' AND v.login_only = 1
           ) AS restricted`,
      ).get(imageId) as { public: number; restricted: number };
      if (row.public) return "public";
      if (row.restricted) return "restricted";
      return "internal";
    },
  };
}

export type SiteRepo = ReturnType<typeof createSiteRepo>;
