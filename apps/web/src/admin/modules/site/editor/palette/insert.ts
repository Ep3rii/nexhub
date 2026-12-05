import type { Doc } from "@nexhub/shared/site/doc";
import type { NodeType } from "@nexhub/shared/site/nodes/index";
import { find, insert, type TreeTarget } from "@nexhub/shared/site/tree";
import { useCallback } from "react";
import { useEditor } from "../model/EditorModel.tsx";
import { createNode } from "../model/nodes.ts";
import type { CommandResult } from "../model/state.ts";
import { useAnnounce } from "../structure/Announcer.tsx";
import { containerPhrase, nodeLabel } from "../structure/announce.ts";

/**
 * Inserção pela paleta (research R9, R22; FR-006): o bloco entra **depois do nó selecionado**,
 * na mesma lista. Com uma `Column` selecionada, entra no fim dela (nada fica ao lado de uma
 * coluna: a `Section` só tem colunas). Sem seleção, no fim do documento. A paleta oferece os tipos
 * que cabem nesse lugar (regras de lugar, níveis e o limite de nós de tree.ts).
 */

/** Gênero gramatical do rótulo de cada tipo, para "inserido" / "inserida" (como em announce.ts). */
const FEMININE: ReadonlySet<NodeType> = new Set<NodeType>([
  "Section",
  "Column",
  "Grid",
  "Image",
  "Table",
  "LinkBar",
]);

/** Lugar de inserção da paleta para a seleção atual. */
export function paletteTarget(doc: Doc, selection: string | null): TreeTarget {
  const found = selection ? find(doc, selection) : null;
  if (!found) return { parentId: null, index: doc.nodes.length };
  if (found.node.type === "Column")
    return { parentId: found.node.id, index: found.node.children?.length ?? 0 };
  return { parentId: found.parent?.id ?? null, index: found.index + 1 };
}

/** O tipo pode ser inserido em `target`? (executa a operação pura sem aplicar). */
export function canInsertAt(doc: Doc, type: NodeType, target: TreeTarget): boolean {
  return insert(doc, createNode(type), target).ok;
}

/** Tipos de `types` que cabem em `target`. */
export function allowedTypes(doc: Doc, types: readonly NodeType[], target: TreeTarget): Set<NodeType> {
  return new Set(types.filter((t) => canInsertAt(doc, t, target)));
}

/** Frase do lugar de inserção ("depois de Texto, na coluna 2"; "no fim da página"). */
export function targetPhrase(doc: Doc, target: TreeTarget): string {
  const parent = target.parentId ? (find(doc, target.parentId)?.node ?? null) : null;
  const list = parent ? (parent.children ?? []) : doc.nodes;
  // `containerPhrase` traz o artigo ("a coluna 2", "o cabeçalho"): "na coluna 2", "do cabeçalho".
  const where = containerPhrase(doc, parent);
  const before = list[target.index - 1];
  if (list.length === 0) return `Os blocos entram n${where}.`;
  if (!before) return `Os blocos entram no início d${where}.`;
  return `Os blocos entram depois de ${nodeLabel(before.type)}, n${where}.`;
}

/** "Texto inserido na coluna 2, posição 1 de 3." (a partir do documento depois do comando). */
export function insertAnnouncement(doc: Doc, id: string): string {
  const found = find(doc, id);
  if (!found) return "Bloco não encontrado.";
  const { node, parent, index } = found;
  const siblings = parent ? (parent.children?.length ?? 0) : doc.nodes.length;
  const feminine = FEMININE.has(node.type);
  const where = containerPhrase(doc, parent);
  return `${nodeLabel(node.type)} ${feminine ? "inserida" : "inserido"} n${where}, posição ${index + 1} de ${siblings}.`;
}

/** Motivo de uma inserção recusada, no mesmo formato dos outros anúncios. */
export function insertFailureAnnouncement(message: string): string {
  return `Não é possível inserir: ${message}`;
}

/**
 * Insere um tipo no modelo (`insert`, um passo de desfazer; o nó novo fica selecionado) e anuncia
 * o resultado ou o motivo da recusa na região `aria-live` do editor.
 */
export function useInsertCommand(): (type: NodeType, target: TreeTarget) => CommandResult {
  const { run } = useEditor();
  const announce = useAnnounce();
  return useCallback(
    (type, target) => {
      const result = run({ type: "insert", node: type, target });
      if (result.ok && result.state.selection)
        announce(insertAnnouncement(result.state.doc, result.state.selection));
      else if (!result.ok) announce(insertFailureAnnouncement(result.message));
      return result;
    },
    [run, announce],
  );
}
