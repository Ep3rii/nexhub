import {
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "../../../../ui/cn.ts";

/**
 * Árvore ARIA compartilhada (padrão *treeview* do APG; research R9, R22): `role="tree"`,
 * `treeitem` com `aria-level`, `aria-setsize`, `aria-posinset`, `aria-expanded` e
 * `aria-selected`, filhos em `role="group"` e foco itinerante (só o item ativo tem
 * `tabIndex=0`). O grupo de filhos fica **ao lado** do item no DOM e é dele por `aria-owns`: assim
 * o conteúdo visível do item é só o rótulo (e o botão "Ações"), e o nome acessível dele contém
 * todo o texto visível (WCAG 2.5.3; regra `label-content-name-mismatch` do axe). Teclas: ↑/↓ (item visível anterior/seguinte), → (expande; se já expandido, vai
 * ao primeiro filho), ← (recolhe; se recolhido, vai ao pai), Home/End, Enter/Espaço (seleciona) e
 * letras (busca pelo começo do rótulo, sem diferenciar maiúsculas e acentos). Serve ao painel
 * Estrutura do editor e ao editor de menu.
 *
 * Teclas extras (os comandos de mover da Estrutura) passam por `onItemKeyDown` antes da
 * navegação; se ele devolver `true`, a árvore não faz mais nada com a tecla.
 */
export type TreeItem = {
  id: string;
  /** Nome acessível do item (também usado na busca por letras). */
  label: string;
  children?: TreeItem[];
};

export type TreeViewHandle = {
  /** Torna o item ativo, expande os ancestrais e põe o foco nele (depois da próxima renderização). */
  focus: (id: string) => void;
};

export interface TreeViewProps<T extends TreeItem> {
  items: readonly T[];
  /** Nome acessível da árvore (ex.: "Estrutura da página"). */
  label: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** A seleção acompanha o foco (padrão `true`, árvore de seleção única). */
  selectionFollowsFocus?: boolean;
  /** Teclas extras; devolva `true` quando tratou a tecla. */
  onItemKeyDown?: (event: KeyboardEvent<HTMLElement>, item: T) => boolean;
  /** Conteúdo do item (padrão: o rótulo). */
  renderLabel?: (item: T) => ReactNode;
  /** Controles ao lado do item (ex.: botão "Ações"), fora do foco itinerante. */
  renderActions?: (item: T) => ReactNode;
  className?: string;
  ref?: Ref<TreeViewHandle>;
}

type Visible<T> = { item: T; level: number; parentId: string | null };

const TYPEAHEAD_MS = 500;

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
}

/** Mapa id → pai, para expandir os ancestrais de um item. */
function parentMap<T extends TreeItem>(items: readonly T[]): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const go = (list: readonly TreeItem[], parent: string | null) => {
    for (const it of list) {
      out.set(it.id, parent);
      if (it.children) go(it.children, it.id);
    }
  };
  go(items, null);
  return out;
}

export function TreeView<T extends TreeItem>({
  items,
  label,
  selectedId,
  onSelect,
  selectionFollowsFocus = true,
  onItemKeyDown,
  renderLabel,
  renderActions,
  className,
  ref,
}: TreeViewProps<T>) {
  const baseId = useId();
  // Recolhidos (o padrão é tudo expandido: a estrutura de uma página é curta).
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const pendingFocus = useRef<string | null>(null);
  const itemRefs = useRef(new Map<string, HTMLDivElement>());
  const typeahead = useRef({ text: "", at: 0 });

  const parents = useMemo(() => parentMap(items), [items]);

  const visible = useMemo(() => {
    const out: Visible<T>[] = [];
    const go = (list: readonly T[], level: number, parentId: string | null) => {
      for (const item of list) {
        out.push({ item, level, parentId });
        if (item.children?.length && !collapsed.has(item.id)) go(item.children as T[], level + 1, item.id);
      }
    };
    go(items, 1, null);
    return out;
  }, [items, collapsed]);

  /** Expande os ancestrais de `id` (sem mudar o estado se já estão expandidos). */
  const reveal = useCallback(
    (id: string) => {
      const toOpen: string[] = [];
      for (let p = parents.get(id) ?? null; p !== null; p = parents.get(p) ?? null) toOpen.push(p);
      setCollapsed((prev) => {
        if (!toOpen.some((p) => prev.has(p))) return prev;
        const next = new Set(prev);
        for (const p of toOpen) next.delete(p);
        return next;
      });
    },
    [parents],
  );

  // A seleção externa (canvas) define o item ativo e revela os ancestrais, sem roubar o foco.
  useEffect(() => {
    if (selectedId !== null && parents.has(selectedId)) {
      setActiveId(selectedId);
      reveal(selectedId);
    }
  }, [selectedId, parents, reveal]);

  const flushFocus = useCallback(() => {
    const id = pendingFocus.current;
    if (id === null) return;
    const el = itemRefs.current.get(id);
    if (el) {
      pendingFocus.current = null;
      if (document.activeElement !== el) el.focus();
      // já com o foco, mas movido para fora da tela: `focus()` não rolaria até ele (WCAG 2.4.11)
      else el.scrollIntoView?.({ block: "nearest" });
    }
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      focus(id: string) {
        pendingFocus.current = id;
        setActiveId(id);
        reveal(id);
        // Se nada precisar renderizar de novo, o efeito abaixo não roda: tenta já.
        queueMicrotask(flushFocus);
      },
    }),
    [reveal, flushFocus],
  );

  // Depois de cada renderização: foco pendente (o item pode ter sido recriado noutro pai).
  useEffect(() => {
    flushFocus();
  });

  // Item ativo que sumiu (excluído, recolhido): cai no selecionado ou no primeiro visível.
  const current =
    (activeId !== null && visible.some((v) => v.item.id === activeId) ? activeId : null) ??
    (selectedId !== null && visible.some((v) => v.item.id === selectedId) ? selectedId : null) ??
    visible[0]?.item.id ??
    null;

  function moveTo(id: string) {
    setActiveId(id);
    itemRefs.current.get(id)?.focus();
    if (selectionFollowsFocus && id !== selectedId) onSelect(id);
  }

  function setExpanded(id: string, open: boolean) {
    setCollapsed((prev) => {
      if (prev.has(id) === !open) return prev;
      const next = new Set(prev);
      if (open) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function search(char: string, fromIndex: number) {
    const now = Date.now();
    const t = typeahead.current;
    t.text = now - t.at > TYPEAHEAD_MS ? char : t.text + char;
    t.at = now;
    // Mesmo caractere repetido ("tt"): passa ao próximo que começa com ele (padrão do APG).
    const folded = fold(t.text);
    const repeated = [...folded].every((c) => c === folded[0]);
    const query = repeated ? folded.slice(0, 1) : folded;
    const start = repeated ? fromIndex + 1 : fromIndex;
    for (let k = 0; k < visible.length; k++) {
      const v = visible[(start + k) % visible.length] as Visible<T>;
      if (fold(v.item.label).startsWith(query)) return v.item.id;
    }
    return null;
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>, entry: Visible<T>) {
    // Teclas vindas de controles dentro do item (botão "Ações", menu) não são da árvore.
    if (event.target !== event.currentTarget) return;
    if (onItemKeyDown?.(event, entry.item)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const pos = visible.findIndex((v) => v.item.id === entry.item.id);
    const hasChildren = Boolean(entry.item.children?.length);
    const expanded = hasChildren && !collapsed.has(entry.item.id);
    let handled = true;
    switch (event.key) {
      case "ArrowDown": {
        const next = visible[pos + 1];
        if (next) moveTo(next.item.id);
        break;
      }
      case "ArrowUp": {
        const prev = visible[pos - 1];
        if (prev) moveTo(prev.item.id);
        break;
      }
      case "ArrowRight":
        if (hasChildren && !expanded) setExpanded(entry.item.id, true);
        else if (expanded) moveTo((entry.item.children as T[])[0]?.id as string);
        break;
      case "ArrowLeft":
        if (expanded) setExpanded(entry.item.id, false);
        else if (entry.parentId !== null) moveTo(entry.parentId);
        break;
      case "Home": {
        const first = visible[0];
        if (first) moveTo(first.item.id);
        break;
      }
      case "End": {
        const last = visible[visible.length - 1];
        if (last) moveTo(last.item.id);
        break;
      }
      case "Enter":
      case " ":
        onSelect(entry.item.id);
        break;
      default:
        if (event.key.length === 1 && event.key.trim() !== "") {
          const hit = search(event.key, pos);
          if (hit) moveTo(hit);
        } else {
          handled = false;
        }
    }
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  const renderList = (list: readonly T[], level: number, parentId: string | null): ReactNode =>
    list.map((item, i) => {
      const hasChildren = Boolean(item.children?.length);
      const expanded = hasChildren && !collapsed.has(item.id);
      const labelId = `${baseId}-${item.id}`;
      const entry: Visible<T> = { item, level, parentId };
      const selected = item.id === selectedId;
      const groupId = `${baseId}-${item.id}-filhos`;
      return (
        <Fragment key={item.id}>
          <div
            ref={(el) => {
              if (el) itemRefs.current.set(item.id, el);
              else itemRefs.current.delete(item.id);
            }}
            role="treeitem"
            aria-labelledby={labelId}
            aria-level={level}
            aria-setsize={list.length}
            aria-posinset={i + 1}
            aria-expanded={hasChildren ? expanded : undefined}
            aria-owns={expanded ? groupId : undefined}
            aria-selected={selected}
            tabIndex={item.id === current ? 0 : -1}
            data-tree-id={item.id}
            className="group/tree-item rounded-md outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
            onKeyDown={(e) => handleKeyDown(e, entry)}
            onFocus={(e) => {
              if (e.target === e.currentTarget && activeId !== item.id) setActiveId(item.id);
            }}
            onClick={(e) => {
              // Só cliques no próprio item (não nos filhos nem nos controles ao lado, como "Ações").
              const target = e.target as Element;
              if (target.closest('[role="treeitem"]') !== e.currentTarget || target.closest("button")) return;
              e.stopPropagation();
              if (target.closest("[data-tree-toggle]")) setExpanded(item.id, !expanded);
              else moveTo(item.id);
            }}
          >
            <div
              className={cn(
                "flex min-h-8 items-center gap-1 rounded-md pr-1",
                selected ? "bg-brand-100 text-brand-900" : "hover:bg-ink-100",
              )}
            >
              {hasChildren ? (
                <span
                  aria-hidden="true"
                  data-tree-toggle=""
                  className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center text-ink-600"
                >
                  {expanded ? "▾" : "▸"}
                </span>
              ) : (
                <span aria-hidden="true" className="inline-block size-6 shrink-0" />
              )}
              <span id={labelId} className="min-w-0 flex-1 cursor-default truncate py-1 text-sm">
                {renderLabel ? renderLabel(item) : item.label}
              </span>
              {renderActions?.(item)}
            </div>
          </div>
          {expanded && (
            // biome-ignore lint/a11y/useSemanticElements: grupo de filhos do padrão treeview (APG), não um fieldset
            <div id={groupId} role="group" className="pl-4">
              {renderList(item.children as T[], level + 1, item.id)}
            </div>
          )}
        </Fragment>
      );
    });

  return (
    <div role="tree" aria-label={label} className={cn("space-y-0.5", className)}>
      {renderList(items, 1, null)}
    </div>
  );
}
