import { useSyncExternalStore } from "react";
import { useSession } from "../../../session.tsx";

/**
 * `draftRev` pré-visualizado de cada alvo (T091; FR-018, FR-019; contracts/api.md, "Publicar").
 *
 * Publicar envia o `draftRev` do rascunho que a pessoa **viu** na pré-visualização; se o rascunho
 * mudou depois disso, o servidor recusa com `409 rev_mismatch` e a pessoa pré-visualiza de novo.
 * Este registro guarda, só em memória da aba, o último `draftRev` pré-visualizado por alvo e por
 * pessoa, para as ações de publicar (PageActions, T093; menu e layout, US3; tema, US7) o lerem.
 *
 * Só números, nada de conteúdo. Cada valor fica preso a quem pré-visualizou: outra conta entrando
 * na mesma aba não herda a pré-visualização de ninguém.
 */

/** Alvo publicável: uma página (`page:<id>`) ou um global. */
export type PreviewedKey = `page:${number}` | "nav" | "header" | "footer" | "theme";

/** Chave do registro para uma página. */
export const pageKey = (pageId: number): PreviewedKey => `page:${pageId}`;

const revs = new Map<PreviewedKey, { userId: number; rev: number }>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

/** Guarda o `draftRev` que `userId` acabou de pré-visualizar. */
export function rememberPreviewedRev(key: PreviewedKey, rev: number, userId: number): void {
  if (!Number.isInteger(rev) || rev < 1) return;
  const cur = revs.get(key);
  if (cur?.rev === rev && cur.userId === userId) return;
  revs.set(key, { userId, rev });
  emit();
}

/** Último `draftRev` que `userId` pré-visualizou no alvo, ou `undefined`. */
export function previewedRev(key: PreviewedKey, userId: number): number | undefined {
  const cur = revs.get(key);
  return cur?.userId === userId ? cur.rev : undefined;
}

/** Esquece o alvo (ex.: depois de publicar, ou ao excluir a página). */
export function forgetPreviewedRev(key: PreviewedKey): void {
  if (revs.delete(key)) emit();
}

/** Esquece tudo. */
export function clearPreviewedRevs(): void {
  if (revs.size === 0) return;
  revs.clear();
  emit();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

/**
 * `draftRev` que a pessoa da sessão atual pré-visualizou no alvo (re-renderiza quando muda);
 * `undefined` sem sessão ou sem pré-visualização. É o valor que "Publicar" envia.
 */
export function usePreviewedRev(key: PreviewedKey): number | undefined {
  const { state } = useSession();
  const userId = state.status === "ready" ? state.me.user.id : null;
  return useSyncExternalStore(
    subscribe,
    () => (userId === null ? undefined : previewedRev(key, userId)),
    () => undefined,
  );
}
