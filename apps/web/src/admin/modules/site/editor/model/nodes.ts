import type { DocNode } from "@nexhub/shared/site/doc";
import { type NodeType, nodeRegistry } from "@nexhub/shared/site/nodes/index";
import { isSectionLayout, layoutColumns } from "@nexhub/shared/site/style/tokens";
import { type IdGenerator, newNodeId } from "@nexhub/shared/site/tree";

/**
 * Nós novos do editor (paleta e diálogo de inserção; research R22). Cada tipo nasce com os
 * valores iniciais do registro (`defaultProps`); contêineres nascem com a lista de filhos, e a
 * `Section` já vem com uma `Column` vazia por parte do `layout` (contracts/blocks.md, "Section").
 */
export function createNode(type: NodeType, newId: IdGenerator = newNodeId): DocNode {
  const def = nodeRegistry[type];
  const node: DocNode = { id: newId(), type, props: def.defaultProps() };
  if (!def.container) return node;
  if (type === "Section") {
    const layout = node.props.layout;
    const n = isSectionLayout(layout) ? layoutColumns(layout) : 1;
    node.children = Array.from({ length: n }, () => createNode("Column", newId));
  } else {
    node.children = [];
  }
  return node;
}
