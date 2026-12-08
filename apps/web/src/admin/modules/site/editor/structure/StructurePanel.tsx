import type { Doc, DocNode } from "@nexhub/shared/site/doc";
import { type KeyboardEvent, useCallback, useMemo, useRef } from "react";
import { cn } from "../../../../../ui/cn.ts";
import { type TreeItem, TreeView, type TreeViewHandle } from "../../shared/TreeView.tsx";
import { useEditor } from "../model/EditorModel.tsx";
import { nodeLabel, nodeSummary } from "./announce.ts";
import { matchStructureKey } from "./keymap.ts";
import { NodeActionsMenu } from "./NodeActionsMenu.tsx";
import { useMoveCommand } from "./useMoveCommand.ts";

/**
 * Painel Estrutura do editor (research R9, R22): o documento como árvore ARIA (`TreeView`),
 * sincronizada com a seleção do canvas (o mesmo `selection` do modelo nos dois sentidos). Na US1
 * traz os comandos de mover pelo teclado (Alt+↑/↓, Alt+→, Alt+←; T084) e o menu "Ações" mínimo
 * por clique em cada item; depois de cada comando, o foco fica no nó movido e o resultado (ou o
 * motivo da recusa) é anunciado na região `aria-live` do editor. Os demais atalhos entram na US6.
 */
type StructureItem = TreeItem & { type: DocNode["type"]; children?: StructureItem[] };

const ROOT_LABEL: Record<Doc["scope"], string> = {
  page: "Estrutura da página",
  header: "Estrutura do cabeçalho",
  footer: "Estrutura do rodapé",
  section: "Estrutura da seção salva",
};

const EMPTY_TEXT: Record<Doc["scope"], string> = {
  page: "A página ainda não tem blocos.",
  header: "O cabeçalho ainda não tem blocos.",
  footer: "O rodapé ainda não tem blocos.",
  section: "A seção ainda não tem blocos.",
};

/** Rótulo de cada nó na árvore: tipo, número da coluna e resumo ("Texto “Bem-vindo”"). */
function toItems(nodes: readonly DocNode[]): StructureItem[] {
  return nodes.map((node, i) => {
    const summary = nodeSummary(node);
    const base = node.type === "Column" ? `${nodeLabel(node.type)} ${i + 1}` : nodeLabel(node.type);
    const item: StructureItem = {
      id: node.id,
      type: node.type,
      label: summary ? `${base} “${summary}”` : base,
    };
    if (node.children) item.children = toItems(node.children);
    return item;
  });
}

export function StructurePanel({ className }: { className?: string }) {
  const { state, run, readOnly } = useEditor();
  const move = useMoveCommand();
  const tree = useRef<TreeViewHandle>(null);
  // O menu "Ações" aberto fica aqui, fora do item da árvore (NodeActionsMenu, `menuHost`).
  const panel = useRef<HTMLElement>(null);
  const menuHost = useCallback(() => panel.current, []);
  const items = useMemo(() => toItems(state.doc.nodes), [state.doc.nodes]);

  const select = useCallback((id: string) => void run({ type: "select", id }), [run]);
  const focusNode = useCallback((id: string) => tree.current?.focus(id), []);

  const onItemKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>, item: StructureItem) => {
      const command = readOnly ? null : matchStructureKey(event);
      if (!command) return false;
      move(command, item.id);
      // Sucesso ou recusa: o foco continua no nó (recriado se mudou de pai).
      focusNode(item.id);
      return true;
    },
    [move, focusNode, readOnly],
  );

  return (
    <section ref={panel} aria-label="Estrutura" className={cn("relative", className)}>
      <h2 className="mb-2 px-1 text-sm font-semibold text-ink-900">Estrutura</h2>
      {items.length === 0 ? (
        <p className="px-1 text-sm text-ink-700">{EMPTY_TEXT[state.doc.scope]}</p>
      ) : (
        <TreeView
          ref={tree}
          items={items}
          label={ROOT_LABEL[state.doc.scope]}
          selectedId={state.selection}
          onSelect={select}
          onItemKeyDown={onItemKeyDown}
          renderActions={(item) =>
            readOnly ? null : (
              <NodeActionsMenu
                nodeId={item.id}
                nodeLabel={item.label}
                focusNode={focusNode}
                triggerTabIndex={-1}
                menuHost={menuHost}
              />
            )
          }
        />
      )}
    </section>
  );
}
