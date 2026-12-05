import { Ellipsis } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../../../../ui/cn.ts";
import type { MoveDirection } from "../model/move-commands.ts";
import { STRUCTURE_KEYMAP } from "./keymap.ts";
import { useMoveCommand } from "./useMoveCommand.ts";

/**
 * Menu "Ações" mínimo de um nó (T084; FR-043, WCAG 2.5.7): a alternativa por ponteiro simples,
 * sem arrastar, aos comandos de mover ("Mover para cima", "Mover para baixo", "Mover para dentro",
 * "Mover para fora"). Usado pela Estrutura e pelo `NodeFrame` do canvas. Padrão *menu button* do
 * APG: Enter/Espaço/↓ abrem no primeiro item, ↑ no último; ↑/↓/Home/End percorrem; Esc e Tab
 * fecham. Depois do comando, o foco vai para o nó movido (`focusNode`) e o resultado ou o motivo
 * da recusa é anunciado na região `aria-live` do editor. O restante do menu entra na US6 (T148).
 *
 * Com `menuHost` (Estrutura), o menu aberto vai para esse elemento (`position: relative`), fora
 * do item da árvore: o texto visível do item continua sendo só o rótulo, que é o nome acessível
 * dele (WCAG 2.5.3), e a árvore só tem itens e grupos. A posição é escrita pelo CSSOM (aceito pela
 * CSP), logo abaixo do botão e alinhada à direita dele.
 */
export interface NodeActionsMenuProps {
  nodeId: string;
  /** Rótulo do nó no nome do botão ("Ações de Texto “Bem-vindo”"). */
  nodeLabel: string;
  /** Põe o foco no nó depois do comando (Estrutura: o item da árvore; canvas: a moldura). */
  focusNode?: (id: string) => void;
  /** `-1` na Estrutura (lá o teclado usa os atalhos e o foco itinerante); padrão `0`. */
  triggerTabIndex?: number;
  /** Onde o menu aberto é montado (fora do item da árvore); sem ele, junto do botão. */
  menuHost?: () => HTMLElement | null;
  className?: string;
}

const SHORTCUT_ARIA: Record<MoveDirection, string> = {
  moveUp: "Alt+ArrowUp",
  moveDown: "Alt+ArrowDown",
  indent: "Alt+ArrowRight",
  outdent: "Alt+ArrowLeft",
};

function menuItems(menu: HTMLElement | null): HTMLElement[] {
  return Array.from(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
}

export function NodeActionsMenu({
  nodeId,
  nodeLabel,
  focusNode,
  triggerTabIndex = 0,
  menuHost,
  className,
}: NodeActionsMenuProps) {
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const [initial, setInitial] = useState<"first" | "last">("first");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const move = useMoveCommand();

  useEffect(() => {
    if (!open) return;
    const list = menuItems(menuRef.current);
    (initial === "last" ? list[list.length - 1] : list[0])?.focus();
    // Clique fora (do botão e do menu) fecha sem mexer no foco.
    const onPointerDown = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open, initial]);

  const host = open ? (menuHost?.() ?? null) : null;

  // Menu fora do botão: posição relativa ao `menuHost`, logo abaixo do botão.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (!host || !menu || !trigger) return;
    const h = host.getBoundingClientRect();
    const t = trigger.getBoundingClientRect();
    menu.style.top = `${t.bottom - h.top + host.scrollTop + 4}px`;
    menu.style.right = `${Math.max(0, h.right - t.right)}px`;
  }, [host]);

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function choose(direction: MoveDirection) {
    setOpen(false);
    move(direction, nodeId);
    if (focusNode) focusNode(nodeId);
    else triggerRef.current?.focus();
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      setInitial(event.key === "ArrowUp" ? "last" : "first");
      setOpen(true);
    }
  }

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const list = menuItems(menuRef.current);
    const pos = list.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    switch (event.key) {
      case "ArrowDown":
        next = list[(pos + 1) % list.length];
        break;
      case "ArrowUp":
        next = list[(pos - 1 + list.length) % list.length];
        break;
      case "Home":
        next = list[0];
        break;
      case "End":
        next = list[list.length - 1];
        break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      case "Tab":
        setOpen(false);
        return;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    next?.focus();
  }

  const menu = (
    <div
      ref={menuRef}
      id={menuId}
      role="menu"
      aria-label={`Ações de ${nodeLabel}`}
      className={cn(
        "absolute z-20 min-w-56 rounded-md border border-ink-300 bg-white py-1 shadow-lg",
        !host && "top-full right-0 mt-1",
      )}
      onKeyDown={onMenuKeyDown}
    >
      {STRUCTURE_KEYMAP.map((b) => (
        <button
          key={b.command}
          type="button"
          role="menuitem"
          tabIndex={-1}
          aria-keyshortcuts={SHORTCUT_ARIA[b.command]}
          className="flex min-h-8 w-full items-center justify-between gap-4 px-3 py-1 text-left text-sm text-ink-900 hover:bg-ink-100 focus:bg-ink-100 focus:outline-none"
          onClick={(e) => {
            e.stopPropagation();
            choose(b.command);
          }}
        >
          <span>{b.label}</span>
          <span aria-hidden="true" className="text-xs text-ink-600">
            {b.shortcut}
          </span>
        </button>
      ))}
    </div>
  );

  return (
    <div ref={rootRef} className={cn("relative inline-flex", className)}>
      <button
        ref={triggerRef}
        type="button"
        tabIndex={triggerTabIndex}
        aria-label={`Ações de ${nodeLabel}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className="inline-flex size-7 items-center justify-center rounded-md text-ink-700 hover:bg-ink-200 focus-visible:outline-2 focus-visible:outline-brand-600"
        onClick={(e) => {
          e.stopPropagation();
          setInitial("first");
          setOpen((v) => !v);
        }}
        onKeyDown={onTriggerKeyDown}
      >
        <Ellipsis aria-hidden="true" className="size-4" />
      </button>
      {open && (host ? createPortal(menu, host) : menu)}
    </div>
  );
}
