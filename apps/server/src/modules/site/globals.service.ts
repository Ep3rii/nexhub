import type { GlobalDraft, GlobalKey, PublishBody } from "@nexhub/shared/schemas/site";
import { type Doc, validateDoc } from "@nexhub/shared/site/doc";
import {
  countNavItems,
  emptyNav,
  NAV_LIMITS,
  type NavDoc,
  navDocSchema,
  navLeaves,
  navPageIds,
} from "@nexhub/shared/site/nav";
import type { z } from "zod";
import { transaction } from "../../core/db/connection.ts";
import { AppError } from "../../core/http/errors.ts";
import type { CoreContext } from "../../core/modules/types.ts";
import type { AccessService } from "../service-contracts.ts";
import type { ContentFailure, ContentIssue } from "./content.ts";
import { createDocSupport, type PageWarning, pageIdsOf } from "./doc-support.ts";
import { SiteContentError, type ThemeRef } from "./errors.ts";
import { siteInternals } from "./index.ts";
import type { Actor, UserRef } from "./pages.service.ts";
import type { GlobalRow, GlobalVersionRow, RefTarget } from "./repo.ts";

/**
 * Serviço dos documentos globais do site (T114; data-model.md, "Transições" e "Auditoria";
 * contracts/api.md, "Menu, cabeçalho, rodapé e tema"). O tema ainda não é atendido.
 *
 * - Ler, salvar (manual e automático) e publicar são iguais para toda chave. O que muda por
 *   documento fica num `GlobalHandler`: validação, leitura, avisos e referências. O tema entra com
 *   um handler próprio e a chave em `SUPPORTED_GLOBALS` (que também cria as rotas).
 * - Cabeçalho e rodapé são documentos de nós, como as páginas: só os blocos da FR-025, contraste
 *   com o tema **publicado** ao salvar e ao publicar, e o tema atual na resposta.
 * - Sem dono, área nem revisão: a permissão (`GLOBAL_RESOURCES`) é conferida pela guarda da rota.
 * - Publicação, nesta ordem: `draftRev` (`409 rev_mismatch`), `version` (`409 version_mismatch`)
 *   e documento (`400`). O repositório reconfere os dois primeiros dentro da transação.
 * - Gravação, referências, sessões de edição e auditoria vão na mesma transação.
 */

/** Recurso de permissão de cada global (contracts/api.md). */
export const GLOBAL_RESOURCES = {
  nav: "site.navigation",
  header: "site.layout",
  footer: "site.layout",
  theme: "site.layout",
} as const satisfies Record<GlobalKey, string>;

/** Chaves já atendidas pelo serviço e pelas rotas; as outras respondem `404`. */
export const SUPPORTED_GLOBALS = ["nav", "header", "footer"] as const satisfies readonly GlobalKey[];
export type SupportedGlobal = (typeof SUPPORTED_GLOBALS)[number];

type GlobalDocs = { nav: NavDoc; header: Doc; footer: Doc };
export type GlobalWarning = PageWarning;

export interface GlobalDetail<K extends SupportedGlobal = SupportedGlobal> {
  key: K;
  draft: { doc: GlobalDocs[K]; rev: number };
  live: {
    number: number;
    rev: number;
    doc: GlobalDocs[K];
    publishedAt: string;
    publishedBy: UserRef | null;
  } | null;
  warnings: GlobalWarning[];
  /** Tema publicado (só cabeçalho e rodapé), para o editor conferir o contraste. */
  theme?: ThemeRef;
  version: number;
}

/** `warnings`: avisos da própria validação (campos incompletos, imagem inexistente). */
type Checked<T> = { ok: true; doc: T; warnings: GlobalWarning[] } | ContentFailure;

interface GlobalHandler<T> {
  /** O documento depende do tema publicado (contraste): `theme` nas respostas. */
  themed: boolean;
  /** Rascunho guardado, para o painel. Não confere o contraste: o editor precisa abrir para corrigir. */
  readDraft(raw: string): Checked<T>;
  /** Valida o documento; `publish` pode exigir mais que `draft`. */
  validate(input: unknown, level: "draft" | "publish"): Promise<Checked<T>>;
  /** Versão publicada para o painel; ilegível → o mesmo que o site público mostra. */
  readLive(live: GlobalVersionRow): T;
  /** Documento como o painel o recebe (imagens e links resolvidos). */
  present(doc: T): T;
  /** Avisos dos links internos, pela situação atual das páginas de destino. */
  linkWarnings(doc: T): GlobalWarning[];
  refs(doc: T): RefTarget[];
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ validação do menu

const MAX_ISSUES = 100;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Total de itens e níveis, antes do esquema: mensagem clara e custo limitado em menus enormes. */
function navStructureIssue(input: unknown): ContentIssue | null {
  if (!isObject(input) || !Array.isArray(input.items)) return null;
  const items = input.items.filter(isObject);
  const total = input.items.length - items.length + countNavItems({ items });
  if (total > NAV_LIMITS.items) {
    return { path: "items", message: `O menu aceita no máximo ${NAV_LIMITS.items} itens (há ${total}).` };
  }
  for (const [i, item] of input.items.entries()) {
    if (!isObject(item) || !Array.isArray(item.children)) continue;
    const j = item.children.findIndex((child) => isObject(child) && "children" in child);
    if (j >= 0) {
      return {
        path: `items[${i}].children[${j}]`,
        message: "O menu aceita no máximo 2 níveis: um grupo não pode ficar dentro de outro.",
      };
    }
  }
  return null;
}

/** `["items", 0, "children", 1, "label"]` → `items[0].children[1]` (como `navLeaves`) e `label`. */
function navIssue(path: readonly PropertyKey[], message: string): ContentIssue {
  const lastIndex = path.findLastIndex((p) => typeof p === "number");
  const join = (parts: readonly PropertyKey[]) =>
    parts.reduce<string>(
      (acc, p) => (typeof p === "number" ? `${acc}[${p}]` : acc ? `${acc}.${String(p)}` : String(p)),
      "",
    );
  const field = join(path.slice(lastIndex + 1));
  return { path: join(path.slice(0, lastIndex + 1)), ...(field ? { field } : {}), message };
}

/**
 * Problemas do esquema por item. O item é uma união (folha ou grupo): vale o ramo que a pessoa
 * montou, para apontar o campo errado em vez de um "entrada inválida" no item inteiro.
 */
function navSchemaIssues(input: unknown, issues: readonly z.core.$ZodIssue[]): ContentIssue[] {
  const out: ContentIssue[] = [];
  for (const issue of issues) {
    const [root, index] = issue.path;
    if (
      issue.code === "invalid_union" &&
      issue.path.length === 2 &&
      root === "items" &&
      typeof index === "number"
    ) {
      const item = ((input as { items: unknown[] }).items ?? [])[index];
      const branch = issue.errors[isObject(item) && "children" in item ? 1 : 0] ?? [];
      for (const e of branch) out.push(navIssue([...issue.path, ...e.path], navMessage(e)));
      if (branch.length > 0) continue;
    }
    out.push(navIssue(issue.path, navMessage(issue)));
  }
  return out.slice(0, MAX_ISSUES);
}

function navMessage(issue: z.core.$ZodIssue): string {
  return issue.path.at(-1) === "link" && issue.code !== "unrecognized_keys"
    ? "Escolha uma página ou informe um link externo."
    : issue.message;
}

function validateNav(input: unknown): Checked<NavDoc> {
  const structure = navStructureIssue(input);
  if (structure) return { ok: false, reason: "content_invalid", fields: [structure] };
  const parsed = navDocSchema.safeParse(input);
  if (parsed.success) return { ok: true, doc: parsed.data, warnings: [] };
  return {
    ok: false,
    reason: "content_invalid",
    fields: navSchemaIssues(input, parsed.error.issues),
  };
}

// ------------------------------------------------------------------ serviço

export function createGlobalsService(ctx: CoreContext) {
  const { repo, content, editSessions } = siteInternals(ctx);
  const docs = createDocSupport(ctx);

  /** Cabeçalho ou rodapé. */
  function layoutHandler(scope: "header" | "footer"): GlobalHandler<Doc> {
    return {
      themed: true,
      readDraft(raw) {
        const read = content.readForEdit(raw);
        if (!read.ok) return read;
        return validateDoc(read.doc, { scope, level: "draft", imageExists: docs.imageExists });
      },
      validate: (input, level) =>
        level === "publish"
          ? content.validatePublish(input, { scope })
          : content.validateDraft(input, { scope }),
      readLive: (live) => content.readForDisplay(live.doc, { kind: scope, id: live.id, scope }),
      // o link para página indisponível fica como gravado: senão o rascunho não salvaria de novo
      present: (doc) =>
        content.resolveDoc(doc, { ...docs.resolver(pageIdsOf(doc), "login"), keepUnavailable: true }),
      // aparecem em todas as páginas, inclusive para quem não entrou
      linkWarnings: (doc) => docs.linkWarnings(doc, false),
      refs: (doc) => content.refTargets(doc),
    };
  }

  const handlers: { [K in SupportedGlobal]: GlobalHandler<GlobalDocs[K]> } = {
    header: layoutHandler("header"),
    footer: layoutHandler("footer"),
    nav: {
      themed: false,
      readDraft: (raw) => validateNav(parseJson(raw)),
      // o menu não tem campos que só a publicação exija
      validate: async (input) => validateNav(input),
      readLive(live) {
        const checked = validateNav(parseJson(live.doc));
        return checked.ok ? checked.doc : emptyNav();
      },
      present: (doc) => doc,
      /** FR-024: destino despublicado, excluído ou nunca publicado (o item some do site). */
      linkWarnings(doc) {
        const live = new Set(repo.livePageLinks(navPageIds(doc)).map((p) => p.id));
        return navLeaves(doc)
          .filter(({ leaf }) => leaf.link.kind === "page" && !live.has(leaf.link.pageId))
          .map(({ path }) => ({
            path,
            kind: "broken_link" as const,
            message: "O item aponta para uma página indisponível e não aparece no site.",
          }));
      },
      refs: (doc) => content.navRefTargets(doc),
    },
  };

  function load(key: SupportedGlobal): GlobalRow {
    const row = repo.global(key);
    if (!row) throw new AppError("not_found");
    return row;
  }

  const versionMismatch = () => new AppError("conflict", { reason: "version_mismatch" });
  const revMismatch = () =>
    new AppError("conflict", {
      reason: "rev_mismatch",
      message: "O rascunho mudou desde a pré-visualização. Confira e publique de novo.",
    });

  function audit(
    actor: Actor,
    key: SupportedGlobal,
    verb: "update" | "publish",
    summary: Record<string, unknown>,
  ): void {
    ctx.audit.record({
      userId: actor.user.id,
      username: actor.user.username,
      action: `site.${key}.${verb}`,
      resource: GLOBAL_RESOURCES[key],
      itemId: key,
      outcome: "success",
      summary,
      ...(actor.ip ? { ip: actor.ip } : {}),
    });
  }

  function userRef(id: number | null): UserRef | null {
    if (id === null) return null;
    const displayName = ctx.service<AccessService>("access").displayNames([id]).get(id);
    return displayName === undefined ? null : { id, displayName };
  }

  /** `GET /site/globals/:key`. */
  async function get<K extends SupportedGlobal>(key: K): Promise<GlobalDetail<K>> {
    const handler: GlobalHandler<GlobalDocs[K]> = handlers[key];
    const row = load(key);
    // sem `await` até a resposta: uma publicação no meio misturaria os dois estados
    const live = repo.liveGlobal(key);
    const draft = handler.readDraft(row.draft_doc);
    if (!draft.ok) throw new SiteContentError(draft);
    return {
      key,
      draft: { doc: handler.present(draft.doc), rev: row.draft_rev },
      live: live
        ? {
            number: live.number,
            rev: live.rev,
            doc: handler.present(handler.readLive(live)),
            publishedAt: live.created_at,
            publishedBy: userRef(live.created_by),
          }
        : null,
      warnings: [...draft.warnings, ...handler.linkWarnings(draft.doc)],
      ...(handler.themed ? { theme: docs.currentTheme() } : {}),
      version: row.version,
    };
  }

  /** `PUT /site/globals/:key/draft` (manual ou automático, FR-017a). */
  async function saveDraft<K extends SupportedGlobal>(actor: Actor, key: K, input: GlobalDraft) {
    const handler: GlobalHandler<GlobalDocs[K]> = handlers[key];
    const row = load(key);
    if (row.version !== input.version) throw versionMismatch();
    const themeVersionId = handler.themed ? input.themeVersionId : undefined;
    const checked = await handler.validate(input.doc, "draft");
    if (!checked.ok) throw docs.contentError(checked, themeVersionId);

    const at = ctx.clock().toISOString();
    const rev = row.draft_rev + 1;
    const target = { kind: "global", key } as const;
    transaction(ctx.db.get(), () => {
      const doc = JSON.stringify(checked.doc);
      if (!repo.updateGlobalDraft(key, input.version, doc, actor.user.id, at, handler.refs(checked.doc))) {
        throw versionMismatch();
      }
      if (input.autosave === true) {
        // grava o evento `origem: "auto"` só no salvamento que abre a sessão
        editSessions.autosave({ target, actor: actor.user, rev, ...(actor.ip ? { ip: actor.ip } : {}) });
      } else {
        editSessions.closeForUser(target, actor.user.id, "manual_save");
        audit(actor, key, "update", { rev, origem: "manual" });
      }
    });
    const theme = docs.staleTheme(themeVersionId);
    return {
      version: row.version + 1,
      rev,
      savedAt: at,
      warnings: [...checked.warnings, ...handler.linkWarnings(checked.doc)],
      ...(theme ? { theme } : {}),
    };
  }

  /** `POST /site/globals/:key/publish`. */
  async function publish<K extends SupportedGlobal>(
    actor: Actor,
    key: K,
    check: PublishBody,
  ): Promise<{ version: number; liveVersion: number }> {
    const handler: GlobalHandler<GlobalDocs[K]> = handlers[key];
    const row = load(key);
    if (row.draft_rev !== check.draftRev) throw revMismatch();
    if (row.version !== check.version) throw versionMismatch();
    const checked = await handler.validate(parseJson(row.draft_doc), "publish");
    if (!checked.ok) throw new SiteContentError(checked);

    const at = ctx.clock().toISOString();
    return transaction(ctx.db.get(), () => {
      const r = repo.publishGlobal(key, check, actor.user.id, at, handler.refs(checked.doc));
      if (!r.ok) {
        if (r.reason === "rev_mismatch") throw revMismatch();
        if (r.reason === "not_found") throw new AppError("not_found");
        throw versionMismatch();
      }
      editSessions.closeAll({ kind: "global", key }, "publish");
      audit(actor, key, "publish", { versao: r.number, rev: row.draft_rev });
      return { version: row.version + 1, liveVersion: r.number };
    });
  }

  return { get, saveDraft, publish };
}

export type GlobalsService = ReturnType<typeof createGlobalsService>;
