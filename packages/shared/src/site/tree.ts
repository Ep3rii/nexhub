import { checkStructure, type Doc, type DocIssue, type DocNode, type DocReason } from "./doc.ts";
import { type NodeType, nodeRegistry, type ParentKind, placementError } from "./nodes/index.ts";

/**
 * Operações de árvore do construtor (research R22; contracts/blocks.md, "Documento", "Limites" e
 * "Onde cada tipo é permitido"). Puras: nunca alteram a entrada e devolvem um documento novo com
 * compartilhamento estrutural (só os nós no caminho até a mudança são copiados; os demais mantêm a
 * identidade, e o canvas memoriza cada nó por identidade). Toda operação confere a regra de lugar
 * (`allowedIn`) e, no fim, a estrutura inteira (`checkStructure`: colunas das seções, ids, 200 nós,
 * 4 níveis, 48 filhos por grade, 1 MiB). Uma operação recusada devolve o motivo em pt-BR e nenhum
 * documento. Sem Zod em tempo de execução (só os tipos do registro).
 */

/** Destino: `parentId` `null` = raiz do documento; `index` = posição final na lista de filhos. */
export type TreeTarget = { parentId: string | null; index: number };

export type TreeReason = DocReason | "not_found" | "not_allowed";

export type TreeFailure = { ok: false; reason: TreeReason; message: string; fields?: DocIssue[] };
export type TreeResult = { ok: true; doc: Doc } | TreeFailure;

export type FoundNode = {
  node: DocNode;
  /** Pai direto (`null` na raiz). */
  parent: DocNode | null;
  /** Posição na lista de filhos do pai (ou na raiz). */
  index: number;
  /** Índices desde a raiz até o nó. */
  indices: number[];
  /** Nível da FR-012: 1 + quantidade de `Section` e `Grid` acima do nó. */
  level: number;
};

/** Gerador de ids de nó (`^[a-z0-9]{8,16}$`). */
export type IdGenerator = () => string;

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const ID_LENGTH = 10;

type RandomSource = { getRandomValues<T extends Uint8Array>(array: T): T };

/**
 * Id novo: 10 caracteres base 36 de `crypto.getRandomValues` (contracts/blocks.md, "Documento"),
 * sem viés (bytes ≥ 252 são descartados). O `crypto` vem do ambiente (navegador ou Node).
 */
export function newNodeId(): string {
  const crypto = (globalThis as { crypto?: RandomSource }).crypto;
  if (!crypto) throw new Error("crypto.getRandomValues indisponível.");
  let out = "";
  while (out.length < ID_LENGTH) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    for (const b of bytes) {
      if (b >= 252) continue;
      out += ID_ALPHABET[b % 36];
      if (out.length === ID_LENGTH) break;
    }
  }
  return out;
}

const fail = (reason: TreeReason, message: string, fields?: DocIssue[]): TreeFailure =>
  fields ? { ok: false, reason, message, fields } : { ok: false, reason, message };

const NOT_FOUND = "Bloco não encontrado.";

const nextLevel = (node: DocNode, level: number) =>
  node.type === "Section" || node.type === "Grid" ? level + 1 : level;

// ------------------------------------------------------------------ busca

/** Localiza um nó pelo id (pré-ordem). `null` se não existe. */
export function find(doc: Pick<Doc, "nodes">, id: string): FoundNode | null {
  const go = (list: DocNode[], parent: DocNode | null, prefix: number[], level: number): FoundNode | null => {
    for (let i = 0; i < list.length; i++) {
      const node = list[i] as DocNode;
      const indices = [...prefix, i];
      if (node.id === id) return { node, parent, index: i, indices, level };
      if (node.children) {
        const hit = go(node.children, node, indices, nextLevel(node, level));
        if (hit) return hit;
      }
    }
    return null;
  };
  return go(doc.nodes, null, [], 1);
}

/** Todos os ids da subárvore (inclusive a raiz). */
function subtreeIds(node: DocNode, out: Set<string> = new Set()): Set<string> {
  out.add(node.id);
  for (const child of node.children ?? []) subtreeIds(child, out);
  return out;
}

function docIds(doc: Pick<Doc, "nodes">): Set<string> {
  const out = new Set<string>();
  for (const n of doc.nodes) subtreeIds(n, out);
  return out;
}

// ------------------------------------------------------------------ cópia no caminho

/**
 * Troca a lista de filhos no caminho `indices` (vazio = raiz), copiando só os nós do caminho.
 */
function updateList(
  nodes: DocNode[],
  indices: readonly number[],
  fn: (list: DocNode[]) => DocNode[],
): DocNode[] {
  if (indices.length === 0) return fn(nodes);
  const [head, ...rest] = indices as [number, ...number[]];
  const node = nodes[head] as DocNode;
  const children = updateList(node.children ?? [], rest, fn);
  const copy = nodes.slice();
  copy[head] = { ...node, children };
  return copy;
}

/** Espécie de pai para a regra de lugar, ou a mensagem de recusa se o nó não aceita filhos. */
function parentKind(parent: DocNode | null): ParentKind | string {
  if (!parent) return "root";
  const def = nodeRegistry[parent.type];
  if (!def?.container || !parent.children)
    return `O bloco ${def?.label ?? parent.type} não aceita blocos dentro dele.`;
  return parent.type === "Section" ? "Section" : parent.type === "Grid" ? "Grid" : "Column";
}

/** Lista e indices do destino, ou falha. */
function resolveTarget(
  doc: Doc,
  target: TreeTarget,
): { list: DocNode[]; indices: number[]; kind: ParentKind } | TreeFailure {
  let parent: DocNode | null = null;
  let indices: number[] = [];
  if (target.parentId !== null) {
    const found = find(doc, target.parentId);
    if (!found) return fail("not_found", "Destino não encontrado.");
    parent = found.node;
    indices = found.indices;
  }
  const kind = parentKind(parent);
  if (!(kind === "root" || kind === "Section" || kind === "Column" || kind === "Grid"))
    return fail("not_allowed", kind);
  return { list: parent ? (parent.children as DocNode[]) : doc.nodes, indices, kind };
}

function checkPlacement(nodes: readonly DocNode[], kind: ParentKind, doc: Doc): TreeFailure | null {
  for (const node of nodes) {
    if (!Object.hasOwn(nodeRegistry, node.type))
      return fail("content_invalid", `Tipo de bloco desconhecido: ${String(node.type)}.`);
    const err = placementError(node.type, kind, doc.scope);
    if (err) return fail("not_allowed", err);
  }
  return null;
}

/** Acrescenta a `types` as versões atuais dos tipos novos (mantém a identidade se nada mudar). */
function withTypes(doc: Doc, added: readonly DocNode[]): Doc["types"] {
  let types = doc.types;
  const visit = (n: DocNode) => {
    if (types[n.type] === undefined) {
      if (types === doc.types) types = { ...doc.types };
      types[n.type] = nodeRegistry[n.type].version;
    }
    for (const c of n.children ?? []) visit(c);
  };
  for (const n of added) visit(n);
  return types;
}

/** Confere o documento resultante inteiro (regras de lugar, colunas, ids e limites). */
function finish(next: Doc): TreeResult {
  const r = checkStructure(next);
  if (r.ok) return { ok: true, doc: next };
  const first = r.fields[0];
  return fail(r.reason, first?.message ?? "Documento inválido.", r.fields);
}

/** Cópia profunda de um valor JSON (o documento é JSON; sem `structuredClone`, que é do DOM/Node). */
function copyJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function validIndex(index: number, max: number): boolean {
  return Number.isInteger(index) && index >= 0 && index <= max;
}

// ------------------------------------------------------------------ operações

/**
 * Insere um ou mais nós (com os descendentes) no destino. Os ids precisam ser novos no documento
 * (use `cloneWithNewIds` para seções salvas e cópias).
 */
export function insert(doc: Doc, nodes: DocNode | readonly DocNode[], target: TreeTarget): TreeResult {
  const added = Array.isArray(nodes) ? (nodes as readonly DocNode[]) : [nodes as DocNode];
  if (added.length === 0) return fail("content_invalid", "Nada para inserir.");
  const dest = resolveTarget(doc, target);
  if ("ok" in dest) return dest;
  if (!validIndex(target.index, dest.list.length)) return fail("not_allowed", "Posição de destino inválida.");
  const placement = checkPlacement(added, dest.kind, doc);
  if (placement) return placement;
  const taken = docIds(doc);
  for (const n of added)
    for (const id of subtreeIds(n))
      if (taken.has(id)) return fail("content_invalid", "Id de bloco repetido; gere ids novos para a cópia.");
      else taken.add(id);

  const nodesOut = updateList(doc.nodes, dest.indices, (list) => [
    ...list.slice(0, target.index),
    ...added,
    ...list.slice(target.index),
  ]);
  return finish({ ...doc, types: withTypes(doc, added), nodes: nodesOut });
}

/** Remove o nó (com os descendentes). Uma coluna não sai sozinha: o layout da seção decide. */
export function remove(doc: Doc, id: string): TreeResult {
  const found = find(doc, id);
  if (!found) return fail("not_found", NOT_FOUND);
  if (found.node.type === "Column")
    return fail("not_allowed", "Uma coluna não pode ser removida sozinha; mude o layout da seção.");
  const parentIndices = found.indices.slice(0, -1);
  const nodesOut = updateList(doc.nodes, parentIndices, (list) => [
    ...list.slice(0, found.index),
    ...list.slice(found.index + 1),
  ]);
  return finish({ ...doc, nodes: nodesOut });
}

/**
 * Move o nó para o destino. `target.index` é a posição final (já sem o nó na lista de origem).
 * Recusa mover um nó para dentro dele mesmo ou de um descendente.
 */
export function move(doc: Doc, id: string, target: TreeTarget): TreeResult {
  const found = find(doc, id);
  if (!found) return fail("not_found", NOT_FOUND);
  if (target.parentId !== null && subtreeIds(found.node).has(target.parentId))
    return fail("not_allowed", "Um bloco não pode ser movido para dentro dele mesmo.");
  const sourceParentId = found.parent?.id ?? null;
  const sameList = sourceParentId === target.parentId;
  if (found.node.type === "Column" && !sameList)
    return fail("not_allowed", "Uma coluna só pode mudar de posição dentro da própria seção.");

  // Destino resolvido no documento sem o nó (os índices do pai podem mudar com a retirada).
  const parentIndices = found.indices.slice(0, -1);
  const without: Doc = {
    ...doc,
    nodes: updateList(doc.nodes, parentIndices, (list) => [
      ...list.slice(0, found.index),
      ...list.slice(found.index + 1),
    ]),
  };
  const dest = resolveTarget(without, target);
  if ("ok" in dest) return dest;
  if (!validIndex(target.index, dest.list.length)) return fail("not_allowed", "Posição de destino inválida.");
  if (sameList && target.index === found.index) return { ok: true, doc };
  if (found.node.type !== "Column") {
    const placement = checkPlacement([found.node], dest.kind, doc);
    if (placement) return placement;
  }
  const nodesOut = updateList(without.nodes, dest.indices, (list) => [
    ...list.slice(0, target.index),
    found.node,
    ...list.slice(target.index),
  ]);
  return finish({ ...doc, nodes: nodesOut });
}

/**
 * Duplica o nó (com os descendentes e ids novos) logo depois dele. Devolve também o id da cópia.
 */
export function duplicate(
  doc: Doc,
  id: string,
  newId: IdGenerator = newNodeId,
): { ok: true; doc: Doc; id: string } | TreeFailure {
  const found = find(doc, id);
  if (!found) return fail("not_found", NOT_FOUND);
  if (found.node.type === "Column")
    return fail("not_allowed", "Uma coluna não pode ser duplicada; mude o layout da seção.");
  const [copy] = cloneWithNewIds([found.node], newId, docIds(doc)) as [DocNode];
  const r = insert(doc, copy, { parentId: found.parent?.id ?? null, index: found.index + 1 });
  return r.ok ? { ok: true, doc: r.doc, id: copy.id } : r;
}

/**
 * Cópia profunda com **todos** os ids trocados (seção salva inserida, duplicar, página por modelo;
 * contracts/blocks.md, "Documento"). `taken` são ids a evitar (os do documento de destino); os
 * gerados também entram nele. Props, estilo e opções por tamanho de tela são copiados (sem
 * compartilhar objetos com a origem).
 */
export function cloneWithNewIds(
  nodes: readonly DocNode[],
  newId: IdGenerator = newNodeId,
  taken: Set<string> = new Set(),
): DocNode[] {
  const fresh = (): string => {
    for (let attempt = 0; attempt < 1000; attempt++) {
      const id = newId();
      if (!taken.has(id)) {
        taken.add(id);
        return id;
      }
    }
    throw new Error("Não foi possível gerar um id de bloco único.");
  };
  const clone = (node: DocNode): DocNode => {
    const out: DocNode = { id: fresh(), type: node.type, props: copyJson(node.props) };
    if (node.style !== undefined) out.style = copyJson(node.style);
    if (node.responsive !== undefined) out.responsive = copyJson(node.responsive);
    if (node.children !== undefined) out.children = node.children.map(clone);
    return out;
  };
  return nodes.map(clone);
}

/** O tipo pode ser inserido nesse destino (regra de lugar; não confere limites). */
export function canPlace(doc: Doc, type: NodeType, parentId: string | null): boolean {
  const parent = parentId === null ? null : (find(doc, parentId)?.node ?? null);
  if (parentId !== null && !parent) return false;
  const kind = parentKind(parent);
  if (!(kind === "root" || kind === "Section" || kind === "Column" || kind === "Grid")) return false;
  return placementError(type, kind, doc.scope) === null;
}
