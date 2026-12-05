import { type Doc, walkDoc } from "@nexhub/shared/site/doc";
import type { NodeType } from "@nexhub/shared/site/nodes/index";

/**
 * Índice `id → { pai, posição, profundidade }` do documento (research R22), derivado com
 * `useMemo` a cada documento novo. Serve à Estrutura, ao canvas e aos anúncios ("posição N de M").
 */
export type IndexEntry = {
  type: NodeType;
  /** Pai direto (`null` na raiz). */
  parentId: string | null;
  /** Posição na lista de filhos do pai (0 = primeira). */
  index: number;
  /** Quantidade de irmãos, contando o próprio nó. */
  siblings: number;
  /** Nível da FR-012: 1 + quantidade de `Section` e `Grid` acima do nó. */
  depth: number;
};

export type TreeIndex = ReadonlyMap<string, IndexEntry>;

export function buildIndex(doc: Pick<Doc, "nodes">): TreeIndex {
  const out = new Map<string, IndexEntry>();
  walkDoc(doc, (node, _path, parent, level) => {
    const list = parent ? (parent.children ?? []) : doc.nodes;
    out.set(node.id, {
      type: node.type,
      parentId: parent?.id ?? null,
      index: list.indexOf(node),
      siblings: list.length,
      depth: level,
    });
  });
  return out;
}
