import { useEffect, useSyncExternalStore } from "react";

/**
 * Quantos diálogos modais estão abertos. Enquanto houver algum, o que fica fora dele (ex.: as
 * notificações) é marcado como `inert`: o Tab não escapa do diálogo para um toast que já estava
 * na tela (a armadilha de foco da Radix não cobre o que vive em outro portal).
 */

let open = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

/** Registra o diálogo como aberto enquanto `active` for verdadeiro. */
export function useModalLayer(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    open += 1;
    emit();
    return () => {
      open -= 1;
      emit();
    };
  }, [active]);
}

export function useAnyModalOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open > 0,
    () => false,
  );
}
