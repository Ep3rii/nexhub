/**
 * Cópias locais de alterações não salvas do painel (`nexhub.draft.*` no `localStorage`; FR-017a
 * da 002, research R25). O núcleo do painel só conhece o prefixo e a limpeza: apaga tudo ao sair
 * da conta e as cópias de outra pessoa ao entrar. Quem grava e lê as cópias é o módulo que edita
 * (o editor do site, `modules/site/editor/autosave/draft-storage.ts`).
 */

export const DRAFT_PREFIX = "nexhub.draft.";

/**
 * Depois de sair da conta, nenhuma cópia nova é gravada até a próxima entrada: o editor ainda
 * aberto desmonta logo depois do `logout` e gravaria de novo a cópia que acabou de ser apagada.
 */
let signedOut = false;

/** `true` entre o `logout` do painel e a próxima entrada (cópias locais bloqueadas). */
export function draftsLocked(): boolean {
  return signedOut;
}

/** `localStorage` do painel, ou `null` quando o navegador o bloqueia. */
export function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function safeRemove(storage: Storage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // armazenamento indisponível: nada a apagar
  }
}

/** Chaves `nexhub.draft.*` presentes (cópia da lista: dá para apagar enquanto percorre). */
export function draftKeys(storage: Storage): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(DRAFT_PREFIX)) keys.push(key);
    }
  } catch {
    return [];
  }
  return keys;
}

/** `userId` dono de uma chave `nexhub.draft.<userId>.…` (`null` fora do formato). */
function ownerOf(key: string): number | null {
  const id = Number(key.slice(DRAFT_PREFIX.length).split(".")[0]);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Ao sair da conta: apaga todas as chaves `nexhub.draft.*`. */
export function clearAllDrafts(storage: Storage | null = browserStorage()): void {
  signedOut = true;
  if (!storage) return;
  for (const key of draftKeys(storage)) safeRemove(storage, key);
}

/** Ao entrar (inclusive com outra conta no mesmo navegador): apaga as cópias de outro `userId`. */
export function clearOtherUsersDrafts(userId: number, storage: Storage | null = browserStorage()): void {
  signedOut = false;
  if (!storage) return;
  for (const key of draftKeys(storage)) if (ownerOf(key) !== userId) safeRemove(storage, key);
}
