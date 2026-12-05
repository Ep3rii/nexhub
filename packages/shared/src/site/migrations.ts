import { isNodeType, NODE_TYPES, type NodeType, nodeRegistry } from "./nodes/index.ts";

/**
 * Migrações de formato dos nós (contracts/blocks.md, "Versões de formato e migrações"; FR-013;
 * research R5). Cada tipo tem uma lista `{ from: n, to: n + 1, up }` de funções puras e
 * determinísticas. O servidor aplica as migrações **ao ler** (painel, público, seções salvas e
 * modelos) e depois valida o resultado com o esquema atual (`validateDoc`); o editor sempre grava
 * no formato atual, e as versões publicadas guardadas nunca são reescritas.
 *
 * Uma migração só muda `props`, `style` e `responsive` do nó: id, tipo, filhos e posição na árvore
 * são preservados por `migrateDoc`, mesmo que `up` os altere. Um tipo gravado numa versão **maior**
 * que a conhecida (backup de instalação mais nova) é inválido: a edição é recusada e, na exibição,
 * os nós desse tipo são omitidos.
 *
 * Só servidor (o casco público não leva este módulo, research R4).
 */

/** O nó que `up` recebe (cópia, sem os filhos) e devolve. */
export type MigratableNode = {
  id: string;
  type: string;
  props: Record<string, unknown>;
  style?: unknown;
  responsive?: unknown;
};

export interface NodeMigration {
  from: number;
  to: number;
  /** Pura e determinística: mesma entrada, mesma saída, sem efeitos. */
  up(node: MigratableNode): MigratableNode;
}

export type MigrationRegistry = Readonly<Partial<Record<NodeType, readonly NodeMigration[]>>>;

/** Registro real. Todos os tipos estão na versão 1; a primeira migração entra junto com a v2. */
export const nodeMigrations: MigrationRegistry = Object.freeze({});

export interface MigrateOptions {
  /** `edit` (padrão: painel e gravação) recusa tipo mais novo; `display` (público) omite os nós. */
  mode?: "edit" | "display";
  /** Registro a usar (padrão: `nodeMigrations`). Os testes passam migrações de exemplo. */
  migrations?: MigrationRegistry;
  /** Versões atuais (padrão: as do `nodeRegistry`). Os testes simulam uma versão nova. */
  versions?: Partial<Record<NodeType, number>>;
}

/** Tipo gravado numa versão maior que a conhecida. */
export type NewerType = { type: NodeType; version: number; known: number };

export type MigrateIssue = { path: string; field?: string; message: string };

export type MigrateResult =
  | {
      ok: true;
      /** Documento no formato atual (o próprio objeto recebido se nada mudou); falta validar. */
      doc: unknown;
      /** Houve conversão ou omissão (a gravação só acontece no próximo salvamento). */
      changed: boolean;
      /** Tipos mais novos cujos nós foram omitidos (só no modo `display`). */
      omitted: NewerType[];
    }
  | { ok: false; reason: "content_invalid"; newer: NewerType[]; fields: MigrateIssue[] };

/**
 * Teto de aninhamento percorrido. Um documento válido tem no máximo 4 níveis (FR-012), cerca de
 * 10 objetos de profundidade; além do teto o nó fica como está e o `validateDoc` recusa.
 */
const MAX_WALK_DEPTH = 32;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Cópia profunda de dados JSON: `up` nunca altera o documento recebido. */
const cloneJson = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

function currentVersion(type: NodeType, opts: MigrateOptions): number {
  return opts.versions?.[type] ?? nodeRegistry[type].version;
}

function newerMessage(n: NewerType): string {
  return `O bloco ${nodeRegistry[n.type].label} está numa versão mais nova (${n.version}) que a conhecida (${n.known}); atualize o Nexhub para editar este conteúdo.`;
}

class MigrationError extends Error {
  readonly path: string;
  constructor(path: string, message: string) {
    super(message);
    this.path = path;
  }
}

/** Aplica a cadeia `from` → `to` a um nó (sem os filhos). */
function upgradeNode(
  raw: Record<string, unknown> & { props: Record<string, unknown> },
  type: NodeType,
  from: number,
  to: number,
  chain: readonly NodeMigration[],
  path: string,
): Pick<MigratableNode, "props" | "style" | "responsive"> {
  const label = nodeRegistry[type].label;
  let cur: MigratableNode = { id: String(raw.id), type, props: raw.props };
  if (raw.style !== undefined) cur.style = raw.style;
  if (raw.responsive !== undefined) cur.responsive = raw.responsive;
  for (let v = from; v < to; v++) {
    const step = chain.find((m) => m.from === v);
    if (!step || step.to !== v + 1)
      throw new MigrationError(path, `Não há conversão do bloco ${label} da versão ${v} para a ${v + 1}.`);
    const out: unknown = step.up(cloneJson(cur));
    if (!isObject(out) || !isObject(out.props))
      throw new MigrationError(path, `A conversão do bloco ${label} para a versão ${v + 1} falhou.`);
    const next: MigratableNode = { id: cur.id, type, props: out.props };
    if (out.style !== undefined) next.style = out.style;
    if (out.responsive !== undefined) next.responsive = out.responsive;
    cur = next;
  }
  const result: Pick<MigratableNode, "props" | "style" | "responsive"> = { props: cur.props };
  if (cur.style !== undefined) result.style = cur.style;
  if (cur.responsive !== undefined) result.responsive = cur.responsive;
  return result;
}

/**
 * Converte um documento gravado (banco, backup, seção salva ou modelo) ao formato atual. Não
 * valida: o resultado segue para `validateDoc`. Entrada malformada volta como está (sem `changed`)
 * para o `validateDoc` recusar com o caminho certo.
 */
export function migrateDoc(input: unknown, opts: MigrateOptions = {}): MigrateResult {
  const unchanged: MigrateResult = { ok: true, doc: input, changed: false, omitted: [] };
  if (!isObject(input) || !isObject(input.types) || !Array.isArray(input.nodes)) return unchanged;

  const registry = opts.migrations ?? nodeMigrations;
  const upgrade = new Map<NodeType, { from: number; to: number }>();
  const newer: NewerType[] = [];
  for (const [t, v] of Object.entries(input.types)) {
    if (!isNodeType(t) || typeof v !== "number" || !Number.isInteger(v) || v < 1) continue;
    const known = currentVersion(t, opts);
    if (v > known) newer.push({ type: t, version: v, known });
    else if (v < known) upgrade.set(t, { from: v, to: known });
  }

  if (newer.length && (opts.mode ?? "edit") === "edit")
    return {
      ok: false,
      reason: "content_invalid",
      newer,
      fields: newer.map((n) => ({ path: "", field: `types.${n.type}`, message: newerMessage(n) })),
    };
  if (!newer.length && !upgrade.size) return unchanged;

  const omit = new Set(newer.map((n) => n.type));
  const walk = (list: unknown[], prefix: string, depth: number): unknown[] => {
    const out: unknown[] = [];
    list.forEach((raw, i) => {
      const path = prefix ? `${prefix}.children[${i}]` : `nodes[${i}]`;
      if (!isObject(raw) || depth > MAX_WALK_DEPTH) {
        out.push(raw);
        return;
      }
      const type = isNodeType(raw.type) ? raw.type : null;
      if (type && omit.has(type)) return;
      const node: Record<string, unknown> = { ...raw };
      const step = type ? upgrade.get(type) : undefined;
      // props malformadas ficam como estão: o `validateDoc` recusa com o caminho do nó
      if (type && step && isObject(raw.props)) {
        const up = upgradeNode(
          { ...raw, props: raw.props },
          type,
          step.from,
          step.to,
          registry[type] ?? [],
          path,
        );
        node.props = up.props;
        if (up.style === undefined) delete node.style;
        else node.style = up.style;
        if (up.responsive === undefined) delete node.responsive;
        else node.responsive = up.responsive;
      }
      if (Array.isArray(raw.children)) node.children = walk(raw.children, path, depth + 1);
      out.push(node);
    });
    return out;
  };

  let nodes: unknown[];
  try {
    nodes = walk(input.nodes, "", 1);
  } catch (err) {
    if (!(err instanceof MigrationError)) throw err;
    return {
      ok: false,
      reason: "content_invalid",
      newer: [],
      fields: [{ path: err.path, message: err.message }],
    };
  }

  const types: Record<string, unknown> = { ...input.types };
  for (const [t, { to }] of upgrade) types[t] = to;
  for (const t of omit) delete types[t];
  return { ok: true, doc: { ...input, types, nodes }, changed: true, omitted: newer };
}

/**
 * Confere o registro: para cada tipo, passos `n` → `n + 1` contíguos de 1 até a versão atual, sem
 * passo além dela nem tipo desconhecido. Devolve os problemas (vazio = registro correto).
 */
export function checkMigrations(
  registry: MigrationRegistry = nodeMigrations,
  versions: Partial<Record<NodeType, number>> = {},
): string[] {
  const problems: string[] = [];
  for (const t of Object.keys(registry))
    if (!isNodeType(t)) problems.push(`Migrações para um tipo desconhecido: ${t}.`);
  for (const t of NODE_TYPES) {
    const known = versions[t] ?? nodeRegistry[t].version;
    const chain = registry[t] ?? [];
    for (const m of chain)
      if (m.to !== m.from + 1 || m.from < 1 || m.to > known)
        problems.push(`${t}: passo inválido ${m.from} → ${m.to} (versão atual ${known}).`);
    for (let v = 1; v < known; v++) {
      const steps = chain.filter((m) => m.from === v).length;
      if (steps !== 1) problems.push(`${t}: ${steps} passos da versão ${v} (esperado 1).`);
    }
  }
  return problems;
}
