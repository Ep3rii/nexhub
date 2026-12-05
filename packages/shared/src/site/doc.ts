import { formatNumber } from "../i18n/format.ts";
import type { Link } from "./link-check.ts";
import { GRID_MAX_CHILDREN } from "./nodes/grid.ts";
import {
  type DocScope,
  isNodeType,
  NODE_TYPES,
  type NodeType,
  nodeRegistry,
  type ParentKind,
  placementError,
} from "./nodes/index.ts";
import { type Responsive, responsiveSchema, type StyleSpec, styleSpecSchema } from "./style/style.ts";
import { isSectionLayout, layoutColumns } from "./style/tokens.ts";
import { findForbiddenKey } from "./text.ts";

/**
 * Documento de nós do construtor (contracts/blocks.md, "Documento" e "Limites"; FR-011, FR-012;
 * research R5). Validação em dois níveis: `draft` (gravação do rascunho, manual ou automática:
 * obrigatórios vazios viram aviso `incomplete`) e `publish` (os mesmos viram `content_invalid`).
 * O contraste fica em style/contrast.ts. Só servidor e editor (Zod).
 */

export type { DocScope, NodeType };

export type DocNode = {
  id: string;
  type: NodeType;
  props: Record<string, unknown>;
  style?: StyleSpec;
  responsive?: Responsive;
  children?: DocNode[];
};

export type Doc = {
  format: 1;
  scope: DocScope;
  types: Partial<Record<NodeType, number>>;
  nodes: DocNode[];
};

/** Limites da FR-012 (fonte normativa: contracts/blocks.md, "Limites"). */
export const DOC_LIMITS = Object.freeze({
  nodes: 200,
  depth: 4,
  bytes: 1_048_576,
  gridChildren: GRID_MAX_CHILDREN,
});

export const NODE_ID = /^[a-z0-9]{8,16}$/;
export const DOC_SCOPES: readonly DocScope[] = ["page", "header", "footer", "section"];

export type DocReason = "content_invalid" | "content_limits" | "section_root";
/** Problema num nó: `path` do nó (ex.: `nodes[2].children[1]`) e, se houver, o campo dentro dele. */
export type DocIssue = { path: string; field?: string; message: string };
export type DocWarning = {
  path: string;
  field?: string;
  kind: "incomplete" | "image_missing";
  message: string;
};

export type ValidateResult =
  | { ok: true; doc: Doc; warnings: DocWarning[] }
  | { ok: false; reason: DocReason; fields: DocIssue[] };

export interface ValidateOptions {
  /** Escopo esperado (a rota sabe qual é); outro escopo no documento = `content_invalid`. */
  scope?: DocScope;
  /** `draft` (padrão) ou `publish`. */
  level?: "draft" | "publish";
  /** Confere se a imagem existe em `site_images` (rascunho: aviso; publicação: erro). */
  imageExists?: (id: number) => boolean;
}

const MAX_ISSUES = 100;
const NODE_KEYS = new Set(["id", "type", "props", "style", "responsive", "children"]);
const DOC_KEYS = new Set(["format", "scope", "types", "nodes"]);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Bytes UTF-8 de um texto, igual a `Buffer.byteLength(s, "utf8")` (surrogate isolado = 3 bytes,
 * como o U+FFFD que o Node grava). Sem `TextEncoder`/`Buffer`: o `shared` não depende de DOM nem
 * de tipos do Node.
 */
export function utf8ByteLength(s: string): number {
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/** Tamanho do JSON em bytes UTF-8 (o mesmo do `Buffer.byteLength` do servidor). */
export function docByteLength(value: unknown): number {
  return utf8ByteLength(JSON.stringify(value) ?? "");
}

export function emptyDoc(scope: DocScope): Doc {
  return { format: 1, scope, types: {}, nodes: [] };
}

export const childPath = (parent: string, index: number) =>
  parent ? `${parent}.children[${index}]` : `nodes[${index}]`;

function zodField(prefix: string, path: readonly PropertyKey[]): string {
  let out = prefix;
  for (const p of path) out += typeof p === "number" ? `[${p}]` : `.${String(p)}`;
  return out;
}

type Ctx = {
  scope: DocScope;
  level: "draft" | "publish";
  structureOnly: boolean;
  imageExists?: (id: number) => boolean;
  ids: Set<string>;
  count: number;
  used: Set<NodeType>;
  types: Record<string, unknown>;
  invalid: DocIssue[];
  limits: DocIssue[];
  warnings: DocWarning[];
  stop: boolean;
};

type Parent = ParentKind;

function addInvalid(ctx: Ctx, issue: DocIssue) {
  if (ctx.invalid.length < MAX_ISSUES) ctx.invalid.push(issue);
}

function visit(raw: unknown, path: string, parent: Parent, level: number, ctx: Ctx): DocNode | null {
  if (ctx.stop) return null;
  if (!isObject(raw)) {
    addInvalid(ctx, { path, message: "Nó inválido." });
    return null;
  }
  for (const key of Object.keys(raw))
    if (!NODE_KEYS.has(key)) addInvalid(ctx, { path, field: key, message: `Campo desconhecido: ${key}.` });

  const id = raw.id;
  if (typeof id !== "string" || !NODE_ID.test(id))
    addInvalid(ctx, { path, field: "id", message: "Id de nó inválido." });
  else if (ctx.ids.has(id)) addInvalid(ctx, { path, field: "id", message: "Id de nó repetido." });
  else ctx.ids.add(id);

  const def = isNodeType(raw.type) ? nodeRegistry[raw.type] : undefined;
  if (!def) {
    addInvalid(ctx, { path, field: "type", message: "Tipo de bloco desconhecido." });
    return null;
  }
  const type = def.type as NodeType;
  ctx.used.add(type);
  if (!ctx.structureOnly && ctx.types[type] !== def.version) {
    const v = ctx.types[type];
    addInvalid(ctx, {
      path,
      field: "type",
      message:
        typeof v === "number" && v > def.version
          ? `O bloco ${def.label} está numa versão mais nova (${v}) que a conhecida (${def.version}).`
          : `A versão do bloco ${def.label} não confere com a atual (${def.version}).`,
    });
  }

  const placement = placementError(type, parent, ctx.scope);
  if (placement) addInvalid(ctx, { path, message: placement });

  if (type !== "Column") {
    ctx.count++;
    if (ctx.count > DOC_LIMITS.nodes) {
      ctx.limits.push({ path, message: `O documento passa de ${DOC_LIMITS.nodes} blocos.` });
      ctx.stop = true;
      return null;
    }
    if (level > DOC_LIMITS.depth) {
      ctx.limits.push({
        path,
        message: `O bloco está no nível ${level} de aninhamento; o máximo é ${DOC_LIMITS.depth}.`,
      });
    }
  }

  // props, estilo e opções por tamanho de tela
  let props: Record<string, unknown> | null = null;
  if (!isObject(raw.props)) {
    addInvalid(ctx, { path, field: "props", message: "Propriedades inválidas." });
  } else if (ctx.structureOnly) {
    props = raw.props;
  } else {
    const parsed = def.props.safeParse(raw.props);
    if (parsed.success) props = parsed.data;
    else
      for (const issue of parsed.error.issues)
        addInvalid(ctx, { path, field: zodField("props", issue.path), message: issue.message });
  }
  let style: StyleSpec | undefined;
  if (raw.style !== undefined) {
    if (ctx.structureOnly) style = raw.style as StyleSpec;
    else {
      const parsed = styleSpecSchema.safeParse(raw.style);
      if (parsed.success) style = parsed.data;
      else
        for (const issue of parsed.error.issues)
          addInvalid(ctx, { path, field: zodField("style", issue.path), message: issue.message });
    }
  }
  let responsive: Responsive | undefined;
  if (raw.responsive !== undefined) {
    if (ctx.structureOnly) responsive = raw.responsive as Responsive;
    else {
      const parsed = responsiveSchema.safeParse(raw.responsive);
      if (parsed.success) responsive = parsed.data;
      else
        for (const issue of parsed.error.issues)
          addInvalid(ctx, { path, field: zodField("responsive", issue.path), message: issue.message });
    }
  }

  // filhos
  let children: DocNode[] | undefined;
  if (def.container) {
    if (!Array.isArray(raw.children)) {
      addInvalid(ctx, { path, field: "children", message: "A lista de filhos é obrigatória neste bloco." });
    } else {
      const list = raw.children;
      if (type === "Section") {
        const layout = isObject(raw.props) ? raw.props.layout : undefined;
        const expected = isSectionLayout(layout) ? layoutColumns(layout) : null;
        if (expected !== null && list.length !== expected)
          addInvalid(ctx, {
            path,
            field: "children",
            message: `O layout tem ${expected} colunas, mas a seção tem ${list.length}.`,
          });
      }
      if (type === "Grid" && list.length > DOC_LIMITS.gridChildren)
        ctx.limits.push({
          path,
          message: `A grade tem ${list.length} blocos; o máximo é ${DOC_LIMITS.gridChildren}.`,
        });
      const childLevel = type === "Section" || type === "Grid" ? level + 1 : level;
      const childParent: Parent = type === "Section" ? "Section" : type === "Grid" ? "Grid" : "Column";
      children = [];
      for (let i = 0; i < list.length; i++) {
        const child = visit(list[i], `${path}.children[${i}]`, childParent, childLevel, ctx);
        if (ctx.stop) return null;
        if (child) children.push(child);
      }
    }
  } else if (raw.children !== undefined) {
    addInvalid(ctx, {
      path,
      field: "children",
      message: `O bloco ${def.label} não aceita blocos dentro dele.`,
    });
  }

  if (!props || typeof id !== "string") return null;

  if (!ctx.structureOnly) {
    // obrigatórios ao publicar
    for (const issue of def.incomplete(props)) {
      if (ctx.level === "publish") addInvalid(ctx, { path, field: issue.field, message: issue.message });
      else ctx.warnings.push({ path, field: issue.field, kind: "incomplete", message: issue.message });
    }
    // imagens
    if (ctx.imageExists) {
      const images: Array<{ id: number; field: string }> = (def.imageIds?.(props) ?? []).map((n) => ({
        id: n,
        field: "props.imageId",
      }));
      const bgImage = style?.bg?.image?.imageId;
      if (typeof bgImage === "number") images.push({ id: bgImage, field: "style.bg.image.imageId" });
      for (const img of images) {
        if (ctx.imageExists(img.id)) continue;
        const message = "Imagem não encontrada; escolha outra.";
        if (ctx.level === "publish") addInvalid(ctx, { path, field: img.field, message });
        else ctx.warnings.push({ path, field: img.field, kind: "image_missing", message });
      }
    }
  }

  const node: DocNode = { id, type, props };
  if (style !== undefined) node.style = style;
  if (responsive !== undefined) node.responsive = responsive;
  if (children !== undefined) node.children = children;
  return node;
}

function run(input: unknown, opts: ValidateOptions, structureOnly: boolean): ValidateResult {
  const fail = (reason: DocReason, path: string, message: string, field?: string): ValidateResult => ({
    ok: false,
    reason,
    fields: [field ? { path, field, message } : { path, message }],
  });
  if (!isObject(input)) return fail("content_invalid", "", "Documento inválido.");
  const bytes = docByteLength(input);
  if (bytes > DOC_LIMITS.bytes)
    return fail(
      "content_limits",
      "",
      `O documento tem ${formatNumber(bytes)} bytes; o máximo é ${formatNumber(DOC_LIMITS.bytes)}.`,
    );
  if (!structureOnly) {
    const forbidden = findForbiddenKey(input);
    if (forbidden !== null) return fail("content_invalid", forbidden, "Chave não permitida no documento.");
  }
  for (const key of Object.keys(input))
    if (!DOC_KEYS.has(key)) return fail("content_invalid", "", `Campo desconhecido: ${key}.`, key);
  if (input.format !== 1)
    return fail("content_invalid", "", "Versão do formato do documento inválida.", "format");
  const scope = input.scope;
  if (typeof scope !== "string" || !(DOC_SCOPES as readonly string[]).includes(scope))
    return fail("content_invalid", "", "Escopo do documento inválido.", "scope");
  if (opts.scope && scope !== opts.scope)
    return fail("content_invalid", "", "O documento não é do tipo esperado.", "scope");
  if (!isObject(input.types)) return fail("content_invalid", "", "Versões dos blocos inválidas.", "types");
  for (const [t, v] of Object.entries(input.types))
    if (!isNodeType(t) || typeof v !== "number" || !Number.isInteger(v) || v < 1)
      return fail("content_invalid", "", `Versão de bloco inválida: ${t}.`, `types.${t}`);
  if (!Array.isArray(input.nodes)) return fail("content_invalid", "", "Lista de blocos inválida.", "nodes");
  if (scope === "section") {
    const first = input.nodes[0];
    if (input.nodes.length !== 1 || !isObject(first) || first.type !== "Section")
      return fail("section_root", "", "Uma seção salva precisa ter exatamente uma seção na raiz.");
  }

  const ctx: Ctx = {
    scope: scope as DocScope,
    level: opts.level ?? "draft",
    structureOnly,
    imageExists: opts.imageExists,
    ids: new Set(),
    count: 0,
    used: new Set(),
    types: input.types,
    invalid: [],
    limits: [],
    warnings: [],
    stop: false,
  };
  const nodes: DocNode[] = [];
  for (let i = 0; i < input.nodes.length; i++) {
    const n = visit(input.nodes[i], `nodes[${i}]`, "root", 1, ctx);
    if (ctx.stop) break;
    if (n) nodes.push(n);
  }
  if (ctx.limits.length)
    return { ok: false, reason: "content_limits", fields: ctx.limits.slice(0, MAX_ISSUES) };
  if (ctx.invalid.length) return { ok: false, reason: "content_invalid", fields: ctx.invalid };

  const types: Partial<Record<NodeType, number>> = {};
  for (const t of NODE_TYPES) if (ctx.used.has(t)) types[t] = nodeRegistry[t].version;
  return {
    ok: true,
    doc: { format: 1, scope: scope as DocScope, types, nodes },
    warnings: ctx.warnings,
  };
}

/**
 * Valida um documento vindo de fora (corpo da requisição, banco ou backup), já migrado ao formato
 * atual (migrations.ts). Devolve o documento normalizado (NFC, hex em minúsculas, `types` só com
 * os tipos usados) ou o motivo e os caminhos. Limites (`content_limits`) têm prioridade.
 */
export function validateDoc(input: unknown, opts: ValidateOptions = {}): ValidateResult {
  return run(input, opts, false);
}

/**
 * Só a estrutura: lugares permitidos, colunas das seções, ids, limites de nós, níveis e filhos de
 * grade, sem validar props nem estilo (operações de árvore do editor, tree.ts).
 */
export function checkStructure(
  doc: Doc,
): { ok: true } | { ok: false; reason: DocReason; fields: DocIssue[] } {
  const r = run(doc, {}, true);
  return r.ok ? { ok: true } : r;
}

// ------------------------------------------------------------------ percursos

export type WalkVisitor = (node: DocNode, path: string, parent: DocNode | null, level: number) => void;

/** Percorre o documento em pré-ordem; `level` segue a regra da FR-012. */
export function walkDoc(doc: Pick<Doc, "nodes">, fn: WalkVisitor): void {
  const go = (list: DocNode[], prefix: string, parent: DocNode | null, level: number) => {
    list.forEach((node, i) => {
      const path = childPath(prefix, i);
      fn(node, path, parent, level);
      if (node.children)
        go(node.children, path, node, node.type === "Section" || node.type === "Grid" ? level + 1 : level);
    });
  };
  go(doc.nodes, "", null, 1);
}

/** Nós do documento (contagem recursiva da FR-012: `Column` não conta). */
export function countNodes(nodes: DocNode[]): number {
  let n = 0;
  walkDoc({ nodes }, (node) => {
    if (node.type !== "Column") n++;
  });
  return n;
}

/** Ids de imagens usadas (props e fundo), sem repetição, na ordem em que aparecem. */
export function docImageIds(doc: Pick<Doc, "nodes">): number[] {
  const out = new Set<number>();
  walkDoc(doc, (node) => {
    const def = nodeRegistry[node.type];
    for (const id of def?.imageIds?.(node.props) ?? []) out.add(id);
    const bg = node.style?.bg?.image?.imageId;
    if (typeof bg === "number") out.add(bg);
  });
  return [...out];
}

/** Links do documento com o caminho do nó (avisos de link quebrado, referências, FR-024a). */
export function docLinks(doc: Pick<Doc, "nodes">): Array<{ path: string; link: Link }> {
  const out: Array<{ path: string; link: Link }> = [];
  walkDoc(doc, (node, path) => {
    for (const link of nodeRegistry[node.type]?.links?.(node.props) ?? []) out.push({ path, link });
  });
  return out;
}
