import type { DocNode } from "@nexhub/shared/site/doc";
import { type ContrastEntry, contrastReport, type Palette } from "@nexhub/shared/site/style/contrast";
import type { StyleSpec } from "@nexhub/shared/site/style/style";
import { editorBlockFor } from "../blocks/index.ts";
import type { ContrastInfo } from "../fields/Color.tsx";
import { FIELD_OK, type FieldResult } from "../fields/types.ts";
import type { CommandResult } from "../model/state.ts";
import type { TreeIndex } from "../model/tree-index.ts";

/**
 * Apoio do painel de propriedades (T087): resultado de comando → resultado de campo, edição de
 * `style` por caminho e a medição de contraste exibida nos campos de cor.
 */

/** Converte o resultado do modelo no resultado que o campo exibe (motivo e medição). */
export function toFieldResult(r: CommandResult): FieldResult {
  if (r.ok) return FIELD_OK;
  return r.contrast
    ? { ok: false, message: r.message, contrast: r.contrast }
    : { ok: false, message: r.message };
}

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Cópia de `style` com `path` trocado por `value` (`undefined` apaga). Objetos que ficam vazios
 * somem, para o documento não guardar `{ bg: {} }`. Devolve `undefined` se nada sobra.
 */
export function setStyleAt(
  style: StyleSpec | undefined,
  path: readonly string[],
  value: unknown,
): StyleSpec | undefined {
  const out = setIn(isObject(style) ? style : {}, path, value);
  return out === undefined ? undefined : (out as StyleSpec);
}

function setIn(base: Obj, path: readonly string[], value: unknown): Obj | undefined {
  const [head, ...rest] = path;
  if (head === undefined) return base;
  const copy: Obj = { ...base };
  const next =
    rest.length === 0 ? value : setIn(isObject(base[head]) ? (base[head] as Obj) : {}, rest, value);
  if (next === undefined) delete copy[head];
  else copy[head] = next;
  return Object.keys(copy).length === 0 ? undefined : copy;
}

/** Valor em `path` de um objeto qualquer (ou `undefined`). */
export function getIn(value: unknown, path: readonly string[]): unknown {
  let cur = value;
  for (const k of path) {
    if (!isObject(cur)) return undefined;
    cur = cur[k];
  }
  return cur;
}

/** Ids do nó e de todos os descendentes. */
export function subtreeIds(node: DocNode): Set<string> {
  const out = new Set<string>();
  const go = (n: DocNode) => {
    out.add(n.id);
    for (const c of n.children ?? []) go(c);
  };
  go(node);
  return out;
}

/** Rótulo pt-BR do bloco medido (pelo índice do documento). */
export function entryLabel(entry: Pick<ContrastEntry, "id">, index: TreeIndex): string {
  const type = index.get(entry.id)?.type;
  return editorBlockFor(type)?.label ?? "selecionado";
}

/**
 * Contraste exibido pelos campos de cor de um nó: a medição mais apertada (menor folga sobre o
 * mínimo) entre o próprio nó e os descendentes que exibem texto; `null` quando não há texto.
 */
export function contrastFor(
  doc: { nodes: unknown },
  node: DocNode,
  palette: Palette,
  index: TreeIndex,
): ContrastInfo | null {
  const ids = subtreeIds(node);
  let worst: ContrastEntry | null = null;
  for (const e of contrastReport(doc, palette)) {
    if (!ids.has(e.id)) continue;
    if (worst === null || score(e) < score(worst)) worst = e;
  }
  if (!worst) return null;
  const info: ContrastInfo = {
    ratio: worst.ratio,
    minimum: worst.minimum,
    ok: worst.ok,
    nodeLabel: entryLabel(worst, index),
  };
  if (worst.reason) info.reason = worst.reason;
  return info;
}

/** Folga da medição: falta de véu primeiro, depois a menor razão relativa ao mínimo. */
function score(e: ContrastEntry): number {
  return e.reason === "contrast_image_overlay" ? Number.NEGATIVE_INFINITY : e.ratio / e.minimum;
}
