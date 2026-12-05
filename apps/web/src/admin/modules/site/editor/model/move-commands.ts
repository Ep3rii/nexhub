import type { Doc, DocNode } from "@nexhub/shared/site/doc";
import { find, type TreeTarget } from "@nexhub/shared/site/tree";

/**
 * Comandos de mover da Estrutura (mínimo da US6 na US1; research R22, FR-043). Cada um só
 * calcula o destino; quem aplica é o `move` de packages/shared/src/site/tree.ts, que confere a
 * regra de lugar (`allowedIn`), a profundidade e os limites. Assim, um comando inválido nunca
 * muda o documento e sempre traz o motivo em pt-BR.
 *
 * - `moveUp` / `moveDown`: troca de posição com o irmão anterior / seguinte, na mesma zona.
 * - `indent`: entra no contêiner anterior: no fim da última coluna da seção anterior, ou no fim
 *   da grade anterior.
 * - `outdent`: sai para logo depois do contêiner pai (a seção da coluna, ou a grade).
 */
export type MoveDirection = "moveUp" | "moveDown" | "indent" | "outdent";

export const MOVE_DIRECTIONS: readonly MoveDirection[] = ["moveUp", "moveDown", "indent", "outdent"];

export type MoveTargetResult =
  | { ok: true; target: TreeTarget }
  | { ok: false; reason: "not_found" | "not_allowed"; message: string };

const COLUMN_FIXED = "Uma coluna só pode mudar de posição dentro da própria seção.";

const refuse = (reason: "not_found" | "not_allowed", message: string): MoveTargetResult => ({
  ok: false,
  reason,
  message,
});

/** Destino do comando de mover para o nó `id`, ou o motivo da recusa. */
export function moveTarget(doc: Doc, id: string, direction: MoveDirection): MoveTargetResult {
  const found = find(doc, id);
  if (!found) return refuse("not_found", "Bloco não encontrado.");
  const parentId = found.parent?.id ?? null;
  const siblings: readonly DocNode[] = found.parent ? (found.parent.children ?? []) : doc.nodes;

  switch (direction) {
    case "moveUp":
      if (found.index === 0) return refuse("not_allowed", "O bloco já está na primeira posição.");
      return { ok: true, target: { parentId, index: found.index - 1 } };
    case "moveDown":
      if (found.index >= siblings.length - 1)
        return refuse("not_allowed", "O bloco já está na última posição.");
      return { ok: true, target: { parentId, index: found.index + 1 } };
    case "indent": {
      if (found.node.type === "Column") return refuse("not_allowed", COLUMN_FIXED);
      const prev = found.index > 0 ? siblings[found.index - 1] : undefined;
      if (prev?.type === "Section") {
        const last = prev.children?.[prev.children.length - 1];
        if (!last) return refuse("not_allowed", "A seção anterior não tem colunas.");
        return { ok: true, target: { parentId: last.id, index: last.children?.length ?? 0 } };
      }
      if (prev?.type === "Grid") {
        return { ok: true, target: { parentId: prev.id, index: prev.children?.length ?? 0 } };
      }
      return refuse("not_allowed", "Não há uma seção ou grade logo antes deste bloco para ele entrar.");
    }
    case "outdent": {
      if (found.node.type === "Column") return refuse("not_allowed", COLUMN_FIXED);
      if (!found.parent) return refuse("not_allowed", "O bloco já está no nível mais externo.");
      // O contêiner que o bloco deixa: a seção (quando o pai é uma coluna) ou a própria grade.
      const containerId =
        found.parent.type === "Column" ? (find(doc, found.parent.id)?.parent?.id ?? null) : found.parent.id;
      const container = containerId === null ? null : find(doc, containerId);
      if (!container) return refuse("not_allowed", "O bloco já está no nível mais externo.");
      return {
        ok: true,
        target: { parentId: container.parent?.id ?? null, index: container.index + 1 },
      };
    }
  }
}
