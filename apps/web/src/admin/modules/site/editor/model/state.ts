import { formatRatio } from "@nexhub/shared/i18n/format";
import { checkStructure, type Doc, type DocIssue, type DocNode, walkDoc } from "@nexhub/shared/site/doc";
import { type NodeType, nodeRegistry } from "@nexhub/shared/site/nodes/index";
import { type ContrastEntry, contrastReport, type Palette } from "@nexhub/shared/site/style/contrast";
import {
  type Responsive,
  responsiveSchema,
  type StyleSpec,
  styleSpecSchema,
} from "@nexhub/shared/site/style/style";
import { isSectionLayout, layoutColumns, type SectionLayout } from "@nexhub/shared/site/style/tokens";
import {
  find,
  type IdGenerator,
  newNodeId,
  type TreeReason,
  type TreeTarget,
  duplicate as treeDuplicate,
  insert as treeInsert,
  move as treeMove,
  remove as treeRemove,
} from "@nexhub/shared/site/tree";
import type { z } from "zod";
import { keepResolvedImage, unresolve } from "../../unresolve.ts";
import { type MoveDirection, moveTarget } from "./move-commands.ts";
import { createNode } from "./nodes.ts";

/**
 * Modelo do editor (research R22): estado imutável `{ doc, selection, clipboard, history, dirty,
 * saved }` e comandos puros sobre as operações de packages/shared/src/site/tree.ts. Um comando
 * inválido não muda nada (devolve o mesmo estado) e traz o motivo em pt-BR para o anúncio.
 *
 * - Histórico: até 100 estados (documento e seleção). Edições seguidas do mesmo campo do mesmo nó
 *   com menos de 1 s entre elas viram um passo só. Salvar não limpa o histórico.
 * - Contraste (R24): um comando que deixaria algum texto abaixo do mínimo (ou sobre imagem sem
 *   véu) que antes passava não é aplicado; problemas que já existiam (tema publicado durante a
 *   edição, R25) não bloqueiam as outras edições.
 * - Trocar o `layout` de uma `Section` para menos colunas move o conteúdo das colunas removidas
 *   para o fim da última coluna mantida, no mesmo passo de desfazer (contracts/blocks.md,
 *   "Section"); a confirmação é da interface (`layoutChangeMoves`).
 */

export const HISTORY_LIMIT = 100;
export const GROUP_WINDOW_MS = 1000;

export type Selection = string | null;
export type HistoryEntry = { doc: Doc; selection: Selection };
export type History = {
  past: HistoryEntry[];
  future: HistoryEntry[];
  /** Último passo agrupável: chave (comando, nó e campo) e momento da edição. */
  group: { key: string; at: number } | null;
};

export type EditorState = {
  doc: Doc;
  selection: Selection;
  /** Área de transferência interna (recortar e colar entram na US6, T147). */
  clipboard: DocNode[] | null;
  history: History;
  /** O documento difere do último salvo. */
  dirty: boolean;
  /** Último documento salvo (por identidade) e quando (`null` = carregado, ainda não salvo aqui). */
  saved: { doc: Doc; at: number | null };
};

/** Dependências do ambiente: paleta do tema (contraste), gerador de ids e relógio. */
export type EditorEnv = { palette: Palette; newId?: IdGenerator; now?: () => number };

export type EditorCommand =
  | { type: "insert"; node: NodeType | DocNode | readonly DocNode[]; target: TreeTarget }
  | { type: "move"; id: string; target: TreeTarget }
  /** Comandos de mover da Estrutura (T084): o destino sai de `moveTarget`. */
  | { type: MoveDirection; id: string }
  | { type: "remove"; id: string }
  | { type: "duplicate"; id: string }
  | {
      type: "updateProps";
      id: string;
      /** Campos alterados; `undefined` apaga o campo opcional. */
      props: Record<string, unknown>;
      /** Campo para o agrupamento do histórico (padrão: as chaves de `props`). */
      field?: string;
      at?: number;
    }
  | { type: "updateStyle"; id: string; style: StyleSpec | undefined; field?: string; at?: number }
  | { type: "updateResponsive"; id: string; responsive: Responsive | undefined; field?: string; at?: number }
  | { type: "select"; id: string | null }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "markSaved"; doc: Doc; at?: number }
  | { type: "load"; doc: Doc };

export type CommandReason =
  | TreeReason
  | "contrast_insufficient"
  | "contrast_image_overlay"
  | "nothing_to_undo"
  | "nothing_to_redo";

export type CommandFailure = {
  ok: false;
  reason: CommandReason;
  message: string;
  fields?: DocIssue[];
  /** Medição que recusou o comando (o campo Color mostra a razão e o mínimo). */
  contrast?: ContrastEntry;
};
export type CommandResult = { ok: true; state: EditorState } | CommandFailure;

const fail = (
  reason: CommandReason,
  message: string,
  extra: Partial<CommandFailure> = {},
): CommandFailure => ({
  ok: false,
  reason,
  message,
  ...extra,
});

const NOT_FOUND = "Bloco não encontrado.";

export function createEditorState(doc: Doc): EditorState {
  return {
    doc,
    selection: null,
    clipboard: null,
    history: { past: [], future: [], group: null },
    dirty: false,
    saved: { doc, at: null },
  };
}

// ------------------------------------------------------------------ apoio

/** Troca o nó `id` pelo resultado de `fn`, copiando só os nós do caminho. */
function replaceNode(doc: Doc, id: string, fn: (node: DocNode) => DocNode): Doc | null {
  const found = find(doc, id);
  if (!found) return null;
  const go = (list: DocNode[], depth: number): DocNode[] => {
    const i = found.indices[depth] as number;
    const node = list[i] as DocNode;
    const copy = list.slice();
    copy[i] =
      depth === found.indices.length - 1
        ? fn(node)
        : { ...node, children: go(node.children ?? [], depth + 1) };
    return copy;
  };
  return { ...doc, nodes: go(doc.nodes, 0) };
}

function zodFailure(error: z.ZodError, prefix: string, path: string): CommandFailure {
  const fields: DocIssue[] = error.issues.map((issue) => ({
    path,
    field: [prefix, ...issue.path.map(String)].join("."),
    message: issue.message,
  }));
  return fail("content_invalid", fields[0]?.message ?? "Valor inválido.", { fields });
}

function nodePath(doc: Doc, id: string): string {
  let out = "";
  walkDoc(doc, (node, path) => {
    if (node.id === id) out = path;
  });
  return out;
}

/** Ids dos nós com texto que falham no contraste. */
function failingIds(doc: Doc, palette: Palette): Set<string> {
  const out = new Set<string>();
  for (const e of contrastReport(doc, palette)) if (!e.ok) out.add(e.id);
  return out;
}

/** Primeira medição que passou a falhar entre `before` e `after` (`null` = nenhuma). */
function newContrastFailure(before: Doc, after: Doc, palette: Palette): CommandFailure | null {
  const old = failingIds(before, palette);
  for (const e of contrastReport(after, palette)) {
    if (e.ok || old.has(e.id)) continue;
    if (e.reason === "contrast_image_overlay")
      return fail(
        "contrast_image_overlay",
        "Texto sobre imagem de fundo precisa de um véu; escolha a cor e a opacidade do véu.",
        { contrast: e },
      );
    return fail(
      "contrast_insufficient",
      `Contraste ${formatRatio(e.ratio)}; o mínimo é ${formatRatio(e.minimum)}.`,
      {
        contrast: e,
      },
    );
  }
  return null;
}

/** Aplica um documento novo: confere o contraste, grava o passo no histórico e a seleção. */
function commit(
  state: EditorState,
  doc: Doc,
  env: EditorEnv,
  opts: { selection?: Selection; group?: { key: string; at: number } } = {},
): CommandResult {
  const selection = opts.selection !== undefined ? opts.selection : state.selection;
  if (doc === state.doc) {
    return { ok: true, state: selection === state.selection ? state : { ...state, selection } };
  }
  const contrast = newContrastFailure(state.doc, doc, env.palette);
  if (contrast) return contrast;

  const { history } = state;
  const g = opts.group;
  const merge =
    g !== undefined &&
    history.group !== null &&
    history.group.key === g.key &&
    g.at - history.group.at < GROUP_WINDOW_MS;
  let past = history.past;
  if (!merge) {
    past = [...history.past, { doc: state.doc, selection: state.selection }];
    if (past.length > HISTORY_LIMIT) past = past.slice(past.length - HISTORY_LIMIT);
  }
  return {
    ok: true,
    state: {
      ...state,
      doc,
      selection,
      history: { past, future: [], group: g ?? null },
      dirty: doc !== state.saved.doc,
    },
  };
}

function nowOf(cmd: { at?: number }, env: EditorEnv): number {
  return cmd.at ?? env.now?.() ?? Date.now();
}

function selectionAfterRemove(doc: Doc, state: EditorState, id: string): Selection {
  if (state.selection === null) return null;
  return find(doc, state.selection) ? state.selection : (find(state.doc, id)?.parent?.id ?? null);
}

// ------------------------------------------------------------------ Section: troca de layout

/**
 * Quantos blocos sairão das colunas removidas ao trocar o layout da seção (a interface pede
 * confirmação quando é mais que zero). `0` também quando o nó não é seção.
 */
export function layoutChangeMoves(doc: Doc, id: string, layout: SectionLayout): number {
  const node = find(doc, id)?.node;
  if (node?.type !== "Section") return 0;
  const keep = layoutColumns(layout);
  return (node.children ?? []).slice(keep).reduce((n, col) => n + (col.children?.length ?? 0), 0);
}

/** Colunas para o novo layout: acrescenta vazias ou junta as removidas no fim da última mantida. */
function resizeColumns(columns: readonly DocNode[], count: number, newId: IdGenerator): DocNode[] {
  if (columns.length === count) return columns as DocNode[];
  if (columns.length < count) {
    const extra = Array.from({ length: count - columns.length }, () => createNode("Column", newId));
    return [...columns, ...extra];
  }
  const kept = columns.slice(0, count);
  const moved = columns.slice(count).flatMap((c) => c.children ?? []);
  if (moved.length === 0) return kept;
  const last = kept[count - 1] as DocNode;
  kept[count - 1] = { ...last, children: [...(last.children ?? []), ...moved] };
  return kept;
}

// ------------------------------------------------------------------ comandos

function updateProps(
  state: EditorState,
  cmd: Extract<EditorCommand, { type: "updateProps" }>,
  env: EditorEnv,
) {
  const found = find(state.doc, cmd.id);
  if (!found) return fail("not_found", NOT_FOUND);
  const { node } = found;
  const def = nodeRegistry[node.type];
  const merged: Record<string, unknown> = { ...node.props };
  for (const [k, v] of Object.entries(cmd.props)) {
    if (v === undefined) delete merged[k];
    else merged[k] = v;
  }
  let children = node.children;
  if (node.type === "Section" && isSectionLayout(merged.layout) && merged.layout !== node.props.layout) {
    const count = layoutColumns(merged.layout);
    if (count !== (node.children?.length ?? 0)) {
      // A ordem no celular é uma permutação das colunas antigas: volta à ordem natural.
      delete merged.mobileOrder;
      children = resizeColumns(node.children ?? [], count, env.newId ?? newNodeId);
    }
  }
  // o rascunho chega resolvido (imagens com `image`, links com `slug`): valida o formato gravado
  // e devolve a imagem resolvida para o canvas continuar a exibi-la
  const parsed = def.props.safeParse(unresolve(merged));
  if (!parsed.success) return zodFailure(parsed.error, "props", nodePath(state.doc, cmd.id));
  const props = keepResolvedImage(merged, parsed.data as Record<string, unknown>);

  const next = replaceNode(state.doc, cmd.id, (n) => {
    const out: DocNode = { ...n, props };
    if (children !== undefined) out.children = children;
    return out;
  }) as Doc;
  const check = checkStructure(next);
  if (!check.ok)
    return fail(check.reason, check.fields[0]?.message ?? "Documento inválido.", { fields: check.fields });
  const field = cmd.field ?? Object.keys(cmd.props).sort().join(",");
  // Coluna selecionada que saiu na troca de layout: a seleção passa para a própria seção.
  const selection = state.selection !== null && !find(next, state.selection) ? cmd.id : state.selection;
  return commit(state, next, env, {
    selection,
    group: { key: `props:${cmd.id}:${field}`, at: nowOf(cmd, env) },
  });
}

/** Grava `style` ou `responsive` validados; objeto vazio vira ausência do campo. */
function updateAspect(
  state: EditorState,
  cmd: Extract<EditorCommand, { type: "updateStyle" | "updateResponsive" }>,
  env: EditorEnv,
) {
  const found = find(state.doc, cmd.id);
  if (!found) return fail("not_found", NOT_FOUND);
  const key = cmd.type === "updateStyle" ? "style" : "responsive";
  const value = cmd.type === "updateStyle" ? cmd.style : cmd.responsive;
  let parsedValue: StyleSpec | Responsive | undefined;
  if (value !== undefined) {
    const schema = key === "style" ? styleSpecSchema : responsiveSchema;
    const parsed = schema.safeParse(unresolve(value));
    if (!parsed.success) return zodFailure(parsed.error, key, nodePath(state.doc, cmd.id));
    const data = key === "style" ? keepResolvedImage(value, parsed.data, ["bg", "image"]) : parsed.data;
    parsedValue = isEmpty(data) ? undefined : data;
  }
  const next = replaceNode(state.doc, cmd.id, (n) => {
    const out: DocNode = { ...n };
    if (parsedValue === undefined) delete out[key];
    else if (key === "style") out.style = parsedValue as StyleSpec;
    else out.responsive = parsedValue as Responsive;
    return out;
  }) as Doc;
  return commit(state, next, env, {
    group: { key: `${key}:${cmd.id}:${cmd.field ?? key}`, at: nowOf(cmd, env) },
  });
}

/** Objeto sem nenhum valor definido, em qualquer nível. */
function isEmpty(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value === undefined;
  return Object.values(value).every(isEmpty);
}

/**
 * Aplica um comando. Sucesso: o estado novo (o mesmo objeto se nada mudou). Falha: o motivo, e o
 * estado de quem chamou fica intacto.
 */
export function applyCommand(state: EditorState, cmd: EditorCommand, env: EditorEnv): CommandResult {
  switch (cmd.type) {
    case "insert": {
      const nodes: readonly DocNode[] =
        typeof cmd.node === "string"
          ? [createNode(cmd.node, env.newId ?? newNodeId)]
          : Array.isArray(cmd.node)
            ? (cmd.node as readonly DocNode[])
            : [cmd.node as DocNode];
      const r = treeInsert(state.doc, nodes, cmd.target);
      if (!r.ok) return fail(r.reason, r.message, r.fields ? { fields: r.fields } : {});
      return commit(state, r.doc, env, { selection: nodes[0]?.id ?? state.selection });
    }
    case "move": {
      const r = treeMove(state.doc, cmd.id, cmd.target);
      if (!r.ok) return fail(r.reason, r.message, r.fields ? { fields: r.fields } : {});
      return commit(state, r.doc, env, { selection: cmd.id });
    }
    case "moveUp":
    case "moveDown":
    case "indent":
    case "outdent": {
      const t = moveTarget(state.doc, cmd.id, cmd.type);
      if (!t.ok) return fail(t.reason, t.message);
      const r = treeMove(state.doc, cmd.id, t.target);
      if (!r.ok) return fail(r.reason, r.message, r.fields ? { fields: r.fields } : {});
      return commit(state, r.doc, env, { selection: cmd.id });
    }
    case "remove": {
      const r = treeRemove(state.doc, cmd.id);
      if (!r.ok) return fail(r.reason, r.message, r.fields ? { fields: r.fields } : {});
      return commit(state, r.doc, env, { selection: selectionAfterRemove(r.doc, state, cmd.id) });
    }
    case "duplicate": {
      const r = treeDuplicate(state.doc, cmd.id, env.newId ?? newNodeId);
      if (!r.ok) return fail(r.reason, r.message, r.fields ? { fields: r.fields } : {});
      return commit(state, r.doc, env, { selection: r.id });
    }
    case "updateProps":
      return updateProps(state, cmd, env);
    case "updateStyle":
    case "updateResponsive":
      return updateAspect(state, cmd, env);
    case "select": {
      if (cmd.id !== null && !find(state.doc, cmd.id)) return fail("not_found", NOT_FOUND);
      return { ok: true, state: cmd.id === state.selection ? state : { ...state, selection: cmd.id } };
    }
    case "undo": {
      const { past, future } = state.history;
      const prev = past[past.length - 1];
      if (!prev) return fail("nothing_to_undo", "Nada para desfazer.");
      return {
        ok: true,
        state: {
          ...state,
          doc: prev.doc,
          selection: prev.selection,
          history: {
            past: past.slice(0, -1),
            future: [...future, { doc: state.doc, selection: state.selection }],
            group: null,
          },
          dirty: prev.doc !== state.saved.doc,
        },
      };
    }
    case "redo": {
      const { past, future } = state.history;
      const next = future[future.length - 1];
      if (!next) return fail("nothing_to_redo", "Nada para refazer.");
      return {
        ok: true,
        state: {
          ...state,
          doc: next.doc,
          selection: next.selection,
          history: {
            past: [...past, { doc: state.doc, selection: state.selection }].slice(-HISTORY_LIMIT),
            future: future.slice(0, -1),
            group: null,
          },
          dirty: next.doc !== state.saved.doc,
        },
      };
    }
    case "markSaved":
      // O histórico continua: salvar (manual ou automático) não limpa o desfazer.
      return {
        ok: true,
        state: {
          ...state,
          saved: { doc: cmd.doc, at: nowOf(cmd, env) },
          dirty: state.doc !== cmd.doc,
          // A próxima edição abre um passo novo, mesmo no mesmo campo.
          history: { ...state.history, group: null },
        },
      };
    case "load":
      return { ok: true, state: createEditorState(cmd.doc) };
  }
}

/** Ações do `useReducer`: um comando (com o ambiente) ou um estado já calculado por `run`. */
export type EditorAction =
  | { type: "command"; command: EditorCommand; env: EditorEnv }
  | { type: "commit"; state: EditorState };

/** Redutor puro: comando inválido devolve o mesmo estado. */
export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  if (action.type === "commit") return action.state;
  const r = applyCommand(state, action.command, action.env);
  return r.ok ? r.state : state;
}
