import { formatRatio } from "@nexhub/shared/i18n/format";
import {
  childPath,
  DOC_LIMITS,
  DOC_SCOPES,
  type Doc,
  type DocIssue,
  type DocNode,
  type DocScope,
  type DocWarning,
  docByteLength,
  docImageIds,
  docLinks,
  emptyDoc,
  NODE_ID,
  validateDoc,
} from "@nexhub/shared/site/doc";
import type { ResolvedLink } from "@nexhub/shared/site/link";
import { migrateDoc } from "@nexhub/shared/site/migrations";
import { type NavDoc, navPageIds } from "@nexhub/shared/site/nav";
import {
  isNodeType,
  NODE_TYPES,
  type NodeType,
  nodeRegistry,
  type ParentKind,
  placementError,
} from "@nexhub/shared/site/nodes/index";
import { type ContrastReason, checkDocContrast, contrastReason } from "@nexhub/shared/site/style/contrast";
import {
  MEDIA_SRC,
  type ResolvedImage,
  type Responsive,
  responsiveSchema,
  type StyleSpec,
  styleSpecSchema,
} from "@nexhub/shared/site/style/style";
import { isSectionLayout, layoutColumns } from "@nexhub/shared/site/style/tokens";
import { findForbiddenKey } from "@nexhub/shared/site/text";
import { THEME_SEED, type ThemeDoc, themePalette } from "@nexhub/shared/site/theme";
import type { Logger } from "../../core/log/index.ts";
import type { RefSource, RefTarget } from "./repo.ts";

/**
 * Conteúdo do módulo `site` (T038; contracts/blocks.md, "Documento resolvido", "Contraste",
 * "Versões de formato e migrações" e "Registrar blocos de fases futuras"; research R5, R24;
 * FR-011 a FR-014, FR-047).
 *
 * - **Gravação** (`validateDraft`) e **publicação** (`validatePublish`): migração ao formato atual,
 *   validação do `shared` (`validateDoc`: lista fechada, lugares, links, estilo e limites), os
 *   validadores registrados por outros módulos (`registerBlockValidator`) e o contraste com o
 *   tema **publicado**. No rascunho, obrigatório vazio e imagem inexistente viram avisos; na
 *   publicação, `content_invalid`.
 * - **Exibição** (`readForDisplay`): lê o texto cru do banco, migra (tipos mais novos são
 *   omitidos), retira os nós inválidos e descarta só os valores de estilo inválidos. Cada nó
 *   afetado gera **um** aviso no log com apenas `kind`, `id`, `path` e `reason` — nunca o valor
 *   recusado nem conteúdo do documento (Constituição V).
 * - **Referências** (`refTargets`, `navRefTargets`, `refsFor`): páginas e imagens citadas por um
 *   documento (inclusive `style.bg.image`), para o repositório gravar `site_refs` na mesma
 *   transação da gravação (data-model.md, invariante 7).
 * - **Resolução** (`resolveDoc`): imagens ganham `image: { id, src, width, height }` ao lado do
 *   id e links `page` ganham `slug` ou viram `unavailable`, conforme quem vê.
 *
 * O `site` não conhece os módulos que registram validadores (Constituição III): a dependência vai
 * de quem registra para cá, pelo `SiteService`.
 */

// ------------------------------------------------------------------ tipos

/** Problema devolvido em `fields` (o contraste acrescenta a medição, contracts/api.md). */
export type ContentIssue = DocIssue & {
  ratio?: number;
  minimum?: number;
  foreground?: string;
  background?: string;
};

export type ContentReason = "content_invalid" | "content_limits" | "section_root" | ContrastReason;

export type ContentFailure = { ok: false; reason: ContentReason; fields: ContentIssue[] };
export type ContentSuccess = {
  ok: true;
  /** Documento normalizado no formato atual (o que é gravado). */
  doc: Doc;
  warnings: DocWarning[];
  /** Houve migração de formato (o conteúdo convertido só é gravado no próximo salvamento). */
  migrated: boolean;
};
export type ContentResult = ContentSuccess | ContentFailure;

export type ValidationLevel = "draft" | "publish";

export interface ContentValidateOptions {
  /** Escopo esperado pela rota; outro escopo no documento = `content_invalid`. */
  scope?: DocScope;
  /** Tema contra o qual conferir o contraste (padrão: o tema publicado). */
  theme?: ThemeDoc;
  /** Confere a existência da imagem (padrão: a dependência `imageExists`, se houver). */
  imageExists?: (id: number) => boolean;
}

export interface BlockValidatorInfo {
  /** Caminho do nó no documento (ex.: `nodes[0].children[1].children[0]`). */
  path: string;
  scope: DocScope;
  level: ValidationLevel;
}

/** Recusa de um validador: mensagem única ou lista de campos (relativos ao nó, ex.: `props.x`). */
export type BlockValidatorResult = null | undefined | string | Array<{ field?: string; message: string }>;

export type BlockValidator = (
  node: DocNode,
  info: BlockValidatorInfo,
) => BlockValidatorResult | Promise<BlockValidatorResult>;

/** Tipo do documento lido para exibição (research R5: só isto vai para o log). */
export type DisplayKind = "page" | "header" | "footer" | "section" | "template";

export interface DisplayRef {
  kind: DisplayKind;
  /** Id da versão ou do documento. */
  id: number;
  /** Escopo esperado; outro escopo no documento = documento vazio. */
  scope?: DocScope;
}

/** Dados de uma imagem de `site_images` para a resolução. */
export interface ImageInfo {
  sha256: string;
  ext: string;
  width: number;
  height: number;
}

export interface ResolveDeps {
  /** Imagem existente (ou `null`). */
  image(id: number): ImageInfo | null;
  /**
   * Destino de um link `page` disponível **para quem vê** (publicado e, se restrito, com sessão),
   * ou `null` → `unavailable`. `home` quando o destino é a página inicial.
   */
  page(pageId: number): { slug: string; home?: boolean } | null;
  /**
   * Leitura para edição: o link sem destino disponível continua `{ kind: "page", pageId }`, para o
   * documento poder ser gravado de novo (`unavailable` perderia o destino e seria recusado).
   */
  keepUnavailable?: boolean;
}

export interface SiteContentDeps {
  log: Logger;
  /** Tema publicado atual (padrão: a semente). */
  publishedTheme?: () => ThemeDoc | null | undefined;
  /** Existência da imagem em `site_images` (sem ela, a existência não é conferida). */
  imageExists?: (id: number) => boolean;
}

// ------------------------------------------------------------------ utilidades

const MAX_ISSUES = 100;
const NODE_KEYS = new Set(["id", "type", "props", "style", "responsive", "children"]);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const own = (o: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(o, key) ? o[key] : undefined;

/** Cópia profunda de dados JSON (o documento validado é JSON puro). */
const cloneJson = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const NOT_VALIDATED = "Não foi possível validar o bloco; tente de novo.";

// ------------------------------------------------------------------ serviço

export function createSiteContent(deps: SiteContentDeps) {
  const log = deps.log.child({ module: "site" });
  const validators = new Map<NodeType, BlockValidator[]>();

  function currentTheme(opts: ContentValidateOptions): ThemeDoc {
    return opts.theme ?? deps.publishedTheme?.() ?? THEME_SEED;
  }

  /** Contraste do documento com o tema (`null` = passa). */
  function checkContrast(doc: Pick<Doc, "nodes">, theme: ThemeDoc): ContentFailure | null {
    const problems = checkDocContrast(doc, themePalette(theme));
    const reason = contrastReason(problems);
    if (!reason) return null;
    const fields: ContentIssue[] = problems.slice(0, MAX_ISSUES).map((p) =>
      p.reason === "contrast_image_overlay"
        ? {
            path: p.path,
            field: "style.bg.image.overlay",
            message: "Há texto sobre a imagem de fundo: escolha um véu para garantir a leitura.",
          }
        : {
            path: p.path,
            message: `Contraste insuficiente: ${formatRatio(p.ratio ?? 1)}; o mínimo é ${formatRatio(p.minimum ?? 4.5)}.`,
            ratio: p.ratio,
            minimum: p.minimum,
            foreground: p.foreground,
            background: p.background,
          },
    );
    return { ok: false, reason, fields };
  }

  async function runValidators(doc: Doc, scope: DocScope, level: ValidationLevel): Promise<ContentIssue[]> {
    if (validators.size === 0) return [];
    const jobs: Array<{ node: DocNode; path: string; fn: BlockValidator }> = [];
    const walk = (list: DocNode[], prefix: string) => {
      list.forEach((node, i) => {
        const path = childPath(prefix, i);
        for (const fn of validators.get(node.type) ?? []) jobs.push({ node, path, fn });
        if (node.children) walk(node.children, path);
      });
    };
    walk(doc.nodes, "");
    const issues: ContentIssue[] = [];
    for (const { node, path, fn } of jobs) {
      let result: BlockValidatorResult;
      try {
        // cópia: um validador nunca altera o documento que será gravado
        result = await fn(cloneJson(node), { path, scope, level });
      } catch (err) {
        log.error("Validador de bloco falhou", {
          type: node.type,
          path,
          error: err instanceof Error ? err.name : "erro",
        });
        issues.push({ path, message: NOT_VALIDATED });
        continue;
      }
      if (result === null || result === undefined) continue;
      if (typeof result === "string") {
        issues.push({ path, message: result || NOT_VALIDATED });
        continue;
      }
      if (!Array.isArray(result)) {
        issues.push({ path, message: NOT_VALIDATED });
        continue;
      }
      for (const r of result) {
        const message = isObject(r) && typeof r.message === "string" && r.message ? r.message : NOT_VALIDATED;
        const field = isObject(r) && typeof r.field === "string" && r.field ? r.field : undefined;
        issues.push(field ? { path, field, message } : { path, message });
      }
    }
    return issues.slice(0, MAX_ISSUES);
  }

  async function validate(
    input: unknown,
    level: ValidationLevel,
    opts: ContentValidateOptions,
  ): Promise<ContentResult> {
    // migração ao formato atual (tipo numa versão mais nova que a conhecida: recusa)
    const migrated = migrateDoc(input, { mode: "edit" });
    if (!migrated.ok) return { ok: false, reason: migrated.reason, fields: migrated.fields };

    const checked = validateDoc(migrated.doc, {
      scope: opts.scope,
      level,
      imageExists: opts.imageExists ?? deps.imageExists,
    });
    if (!checked.ok) return checked;

    const custom = await runValidators(checked.doc, checked.doc.scope, level);
    if (custom.length) return { ok: false, reason: "content_invalid", fields: custom };

    const contrast = checkContrast(checked.doc, currentTheme(opts));
    if (contrast) return contrast;

    return { ok: true, doc: checked.doc, warnings: checked.warnings, migrated: migrated.changed };
  }

  // ---------------------------------------------------------------- exibição

  type Display = {
    ref: DisplayRef;
    scope: DocScope;
    types: Record<string, unknown>;
    ids: Set<string>;
    used: Set<NodeType>;
    count: number;
    full: boolean;
  };

  function warn(ref: DisplayRef, path: string, reason: "content_invalid" | "content_limits") {
    // só o tipo do documento, o id, o caminho e o código (research R5; Constituição V)
    log.warn("Conteúdo inválido omitido na exibição", { kind: ref.kind, id: ref.id, path, reason });
  }

  /** Estilo com só os valores válidos (`undefined` se nada sobra). */
  function cleanStyle(raw: unknown): { style: StyleSpec | undefined; dropped: boolean } {
    if (!isObject(raw)) return { style: undefined, dropped: true };
    const whole = styleSpecSchema.safeParse(raw);
    if (whole.success && findForbiddenKey(raw) === null) return { style: whole.data, dropped: false };
    const kept: Record<string, unknown> = {};
    for (const key of Object.keys(raw)) {
      const value = raw[key];
      if (findForbiddenKey({ [key]: value }) !== null) continue;
      const one = styleSpecSchema.safeParse({ [key]: value });
      if (one.success) Object.assign(kept, one.data);
    }
    if (Object.keys(kept).length === 0) return { style: undefined, dropped: true };
    const again = styleSpecSchema.safeParse(kept);
    return again.success ? { style: again.data, dropped: true } : { style: undefined, dropped: true };
  }

  function displayNode(
    raw: unknown,
    path: string,
    parent: ParentKind,
    level: number,
    d: Display,
  ): DocNode | null {
    if (d.full) return null;
    if (!isObject(raw)) {
      warn(d.ref, path, "content_invalid");
      return null;
    }
    const invalid = () => {
      warn(d.ref, path, "content_invalid");
      return null;
    };
    for (const key of Object.keys(raw)) if (!NODE_KEYS.has(key)) return invalid();
    const id = own(raw, "id");
    if (typeof id !== "string" || !NODE_ID.test(id) || d.ids.has(id)) return invalid();
    const type = own(raw, "type");
    if (!isNodeType(type)) return invalid();
    const def = nodeRegistry[type];
    if (d.types[type] !== def.version) return invalid();
    if (placementError(type, parent, d.scope)) return invalid();

    if (type !== "Column") {
      if (d.count >= DOC_LIMITS.nodes) {
        d.full = true;
        warn(d.ref, path, "content_limits");
        return null;
      }
      if (level > DOC_LIMITS.depth) {
        warn(d.ref, path, "content_limits");
        return null;
      }
    }

    const rawProps = own(raw, "props");
    if (!isObject(rawProps) || findForbiddenKey(rawProps) !== null) return invalid();
    const props = def.props.safeParse(rawProps);
    if (!props.success) return invalid();

    let responsive: Responsive | undefined;
    const rawResponsive = own(raw, "responsive");
    if (rawResponsive !== undefined) {
      if (findForbiddenKey(rawResponsive) !== null) return invalid();
      const parsed = responsiveSchema.safeParse(rawResponsive);
      if (!parsed.success) return invalid();
      responsive = parsed.data;
    }

    let children: DocNode[] | undefined;
    const rawChildren = own(raw, "children");
    if (def.container) {
      if (!Array.isArray(rawChildren)) return invalid();
      if (type === "Grid" && rawChildren.length > DOC_LIMITS.gridChildren) {
        warn(d.ref, path, "content_limits");
        return null;
      }
      if (type === "Section") {
        const layout = props.data.layout;
        if (!isSectionLayout(layout) || rawChildren.length !== layoutColumns(layout)) return invalid();
      }
    } else if (rawChildren !== undefined) return invalid();

    // o nó é aceito: conta antes dos filhos (pré-ordem, como na validação)
    d.ids.add(id);
    if (type !== "Column") d.count++;

    let styleDropped = false;
    let style: StyleSpec | undefined;
    const rawStyle = own(raw, "style");
    if (rawStyle !== undefined) {
      const cleaned = cleanStyle(rawStyle);
      style = cleaned.style;
      styleDropped = cleaned.dropped;
    }
    if (styleDropped) warn(d.ref, path, "content_invalid");

    if (def.container && Array.isArray(rawChildren)) {
      const childLevel = type === "Section" || type === "Grid" ? level + 1 : level;
      const childParent: ParentKind = type === "Section" ? "Section" : type === "Grid" ? "Grid" : "Column";
      children = [];
      for (let i = 0; i < rawChildren.length; i++) {
        const child = displayNode(rawChildren[i], `${path}.children[${i}]`, childParent, childLevel, d);
        if (child) children.push(child);
      }
      // uma coluna retirada desmonta o layout da seção: a seção inteira sai
      if (type === "Section" && children.length !== rawChildren.length) return invalid();
    }

    d.used.add(type);
    const node: DocNode = { id, type, props: props.data };
    if (style !== undefined) node.style = style;
    if (responsive !== undefined) node.responsive = responsive;
    if (children !== undefined) node.children = children;
    return node;
  }

  /**
   * Documento guardado (texto cru da coluna `doc` ou objeto) pronto para exibir: migrado, sem os
   * nós inválidos e sem os valores de estilo inválidos (FR-047). Nunca lança.
   */
  function readForDisplay(raw: unknown, ref: DisplayRef): Doc {
    const fallback = emptyDoc(
      ref.scope ?? (ref.kind === "header" || ref.kind === "footer" ? ref.kind : "page"),
    );
    let input: unknown = raw;
    if (typeof raw === "string") {
      try {
        input = JSON.parse(raw);
      } catch {
        warn(ref, "", "content_invalid");
        return fallback;
      }
    }
    if (!isObject(input)) {
      warn(ref, "", "content_invalid");
      return fallback;
    }
    if (docByteLength(input) > DOC_LIMITS.bytes) {
      warn(ref, "", "content_limits");
      return fallback;
    }
    let migrated: ReturnType<typeof migrateDoc>;
    try {
      migrated = migrateDoc(input, { mode: "display" });
    } catch {
      migrated = { ok: false, reason: "content_invalid", newer: [], fields: [] };
    }
    if (!migrated.ok || !isObject(migrated.doc)) {
      warn(ref, "", "content_invalid");
      return fallback;
    }
    const doc = migrated.doc;
    const scope = own(doc, "scope");
    const types = own(doc, "types");
    const nodes = own(doc, "nodes");
    if (
      own(doc, "format") !== 1 ||
      typeof scope !== "string" ||
      !(DOC_SCOPES as readonly string[]).includes(scope) ||
      (ref.scope !== undefined && scope !== ref.scope) ||
      !isObject(types) ||
      findForbiddenKey(types) !== null ||
      !Array.isArray(nodes)
    ) {
      warn(ref, "", "content_invalid");
      return fallback;
    }
    if (scope === "section") {
      const first: unknown = nodes[0];
      if (nodes.length !== 1 || !isObject(first) || own(first, "type") !== "Section") {
        warn(ref, "", "content_invalid");
        return fallback;
      }
    }
    const d: Display = {
      ref,
      scope: scope as DocScope,
      types,
      ids: new Set(),
      used: new Set(),
      count: 0,
      full: false,
    };
    const out: DocNode[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = displayNode(nodes[i], `nodes[${i}]`, "root", 1, d);
      if (node) out.push(node);
      if (d.full) break;
    }
    const usedTypes: Partial<Record<NodeType, number>> = {};
    for (const t of NODE_TYPES) if (d.used.has(t)) usedTypes[t] = nodeRegistry[t].version;
    return { format: 1, scope: scope as DocScope, types: usedTypes, nodes: out };
  }

  // ---------------------------------------------------------------- edição

  /**
   * Documento guardado lido para o painel (editor, seções salvas e modelos): migrado ao formato
   * atual. Um tipo mais novo que o conhecido recusa a edição (`content_invalid` com mensagem).
   */
  function readForEdit(
    raw: unknown,
  ):
    | { ok: true; doc: unknown; migrated: boolean }
    | { ok: false; reason: "content_invalid"; fields: ContentIssue[] } {
    let input: unknown = raw;
    if (typeof raw === "string") {
      try {
        input = JSON.parse(raw);
      } catch {
        return {
          ok: false,
          reason: "content_invalid",
          fields: [{ path: "", message: "Documento ilegível." }],
        };
      }
    }
    const migrated = migrateDoc(input, { mode: "edit" });
    if (!migrated.ok) return { ok: false, reason: migrated.reason, fields: migrated.fields };
    return { ok: true, doc: migrated.doc, migrated: migrated.changed };
  }

  // ---------------------------------------------------------------- referências

  /** Páginas e imagens citadas por um documento de nós (links `page`, imagens e `style.bg.image`). */
  function refTargets(doc: Pick<Doc, "nodes">): RefTarget[] {
    const out: RefTarget[] = [];
    const pages = new Set<number>();
    for (const { link } of docLinks(doc))
      if (link.kind === "page" && !pages.has(link.pageId)) {
        pages.add(link.pageId);
        out.push({ kind: "page", id: link.pageId });
      }
    for (const id of docImageIds(doc)) out.push({ kind: "image", id });
    return out;
  }

  /** Páginas citadas pelo menu (o menu não referencia imagens). */
  function navRefTargets(nav: NavDoc): RefTarget[] {
    return navPageIds(nav).map((id) => ({ kind: "page", id }));
  }

  /**
   * Referências de uma origem (data-model.md `site_refs.source_kind`, `source_id` e `source_key`):
   * `nav` recebe o `NavDoc`; as demais, o documento de nós já validado.
   */
  function refsFor(
    source: RefSource,
    value: Pick<Doc, "nodes"> | NavDoc,
  ): { source: RefSource; targets: RefTarget[] } {
    const isNav =
      (source.kind === "global_draft" || source.kind === "global_version") && source.key === "nav";
    if (isNav) {
      if (!("items" in value)) throw new TypeError("A origem nav exige o documento do menu.");
      return { source, targets: navRefTargets(value) };
    }
    if (!("nodes" in value)) throw new TypeError("A origem exige um documento de nós.");
    return { source, targets: refTargets(value) };
  }

  // ---------------------------------------------------------------- resolução

  function resolveImage(id: number, r: ResolveDeps): ResolvedImage | null {
    const info = r.image(id);
    if (!info) return null;
    const src = `/media/site/${info.sha256}.${info.ext}`;
    if (!MEDIA_SRC.test(src)) return null;
    if (!Number.isInteger(info.width) || !Number.isInteger(info.height) || info.width < 1 || info.height < 1)
      return null;
    return { id, src, width: info.width, height: info.height };
  }

  /** Links `page` (em qualquer nível das props) resolvidos para quem vê. */
  function resolveLinks(value: unknown, r: ResolveDeps, depth: number): unknown {
    if (depth > 32 || typeof value !== "object" || value === null) return value;
    if (Array.isArray(value)) return value.map((v) => resolveLinks(v, r, depth + 1));
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o);
    if (
      keys.length === 2 &&
      o.kind === "page" &&
      typeof o.pageId === "number" &&
      Object.hasOwn(o, "pageId")
    ) {
      const target = r.page(o.pageId);
      if (!target && r.keepUnavailable === true) return { kind: "page", pageId: o.pageId };
      const out: ResolvedLink = target
        ? {
            kind: "page",
            pageId: o.pageId,
            slug: target.slug,
            ...(target.home === true ? { home: true } : {}),
          }
        : { kind: "unavailable" };
      return out;
    }
    const out: Record<string, unknown> = {};
    for (const k of keys) out[k] = resolveLinks(o[k], r, depth + 1);
    return out;
  }

  /**
   * Documento resolvido (contracts/blocks.md, "Documento resolvido"): `props.imageId` e
   * `style.bg.image.imageId` ganham `image: { id, src, width, height }` (imagem inexistente fica
   * sem `image`) e os links `page` ganham `slug` ou viram `{ kind: "unavailable" }` (com
   * `keepUnavailable`, ficam como gravados). Não altera o documento recebido.
   */
  function resolveDoc<D extends Pick<Doc, "nodes">>(doc: D, r: ResolveDeps): D {
    const node = (n: DocNode): DocNode => {
      const props = resolveLinks(n.props, r, 0) as Record<string, unknown>;
      const imageId = own(props, "imageId");
      if (typeof imageId === "number") {
        const image = resolveImage(imageId, r);
        if (image) props.image = image;
      }
      const out: DocNode = { id: n.id, type: n.type, props };
      if (n.style !== undefined) {
        const style = cloneJson(n.style) as StyleSpec & { bg?: { image?: { image?: ResolvedImage } } };
        const bgImage = style.bg?.image;
        if (bgImage && typeof bgImage.imageId === "number") {
          const image = resolveImage(bgImage.imageId, r);
          if (image) bgImage.image = image;
        }
        out.style = style;
      }
      if (n.responsive !== undefined) out.responsive = cloneJson(n.responsive);
      if (n.children !== undefined) out.children = n.children.map(node);
      return out;
    };
    return { ...doc, nodes: doc.nodes.map(node) };
  }

  // ---------------------------------------------------------------- registro

  /**
   * Validador de um tipo de bloco, registrado por outro módulo no `onBoot` (FR-014). Recebe uma
   * cópia do nó já validado pelo esquema; a recusa vira `content_invalid` com o caminho do nó.
   */
  function registerBlockValidator(type: string, fn: BlockValidator): void {
    if (!isNodeType(type)) throw new Error(`Tipo de bloco desconhecido: ${type}.`);
    if (typeof fn !== "function") throw new TypeError("O validador precisa ser uma função.");
    const list = validators.get(type) ?? [];
    list.push(fn);
    validators.set(type, list);
  }

  return {
    validateDraft: (input: unknown, opts: ContentValidateOptions = {}) => validate(input, "draft", opts),
    validatePublish: (input: unknown, opts: ContentValidateOptions = {}) => validate(input, "publish", opts),
    /** Contraste com um tema (padrão: o publicado); usado também na publicação do tema. */
    checkContrast: (doc: Pick<Doc, "nodes">, theme?: ThemeDoc) =>
      checkContrast(doc, theme ?? currentTheme({})),
    readForDisplay,
    readForEdit,
    refTargets,
    navRefTargets,
    refsFor,
    resolveDoc,
    registerBlockValidator,
  };
}

export type SiteContent = ReturnType<typeof createSiteContent>;
