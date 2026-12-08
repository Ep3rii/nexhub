import type { MoveDirection } from "../model/move-commands.ts";

/**
 * Mapa de teclas da Estrutura (research R22). Na US1 só os comandos de mover (T084): Alt+↑/↓
 * movem dentro da zona, Alt+→ entra no contêiner anterior e Alt+← sai do contêiner. Os demais
 * atalhos (recortar, colar, duplicar, excluir, inserir, desfazer, Shift+F10) entram na US6
 * (T147). A navegação sem Alt (setas, Home/End, letras) é do `TreeView`.
 */
export type StructureCommand = MoveDirection;

export type KeyBinding = {
  command: StructureCommand;
  key: string;
  alt?: boolean;
  shift?: boolean;
  ctrl?: boolean;
  /** Atalho como aparece na ajuda e no menu "Ações". */
  shortcut: string;
  /** Texto do comando em pt-BR (menu "Ações" e ajuda). */
  label: string;
};

export const STRUCTURE_KEYMAP: readonly KeyBinding[] = Object.freeze([
  { command: "moveUp", key: "ArrowUp", alt: true, shortcut: "Alt+↑", label: "Mover para cima" },
  { command: "moveDown", key: "ArrowDown", alt: true, shortcut: "Alt+↓", label: "Mover para baixo" },
  { command: "indent", key: "ArrowRight", alt: true, shortcut: "Alt+→", label: "Mover para dentro" },
  { command: "outdent", key: "ArrowLeft", alt: true, shortcut: "Alt+←", label: "Mover para fora" },
]);

/** Parte do `KeyboardEvent` que o mapa lê (facilita os testes). */
export type KeyInput = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

/** Comando ligado à tecla, ou `null`. Modificadores precisam bater exatamente. */
export function matchStructureKey(event: KeyInput): StructureCommand | null {
  for (const b of STRUCTURE_KEYMAP) {
    if (
      event.key === b.key &&
      event.altKey === Boolean(b.alt) &&
      event.shiftKey === Boolean(b.shift) &&
      event.ctrlKey === Boolean(b.ctrl) &&
      !event.metaKey
    )
      return b.command;
  }
  return null;
}

export function bindingOf(command: StructureCommand): KeyBinding {
  return STRUCTURE_KEYMAP.find((b) => b.command === command) as KeyBinding;
}
