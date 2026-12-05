/**
 * Cópia local das alterações não salvas (FR-017a, research R25): fica no `localStorage` do
 * painel, que sobrevive ao fechamento da aba, com a chave `nexhub.draft.<userId>.<kind>.<id|key>`
 * e o valor `{ version, savedAt, doc }` (`version` = versão de base no servidor).
 *
 * - A gravação é **síncrona** (`localStorage`, e não IndexedDB): termina dentro de `pagehide` e
 *   `beforeunload`, quando a aba está fechando.
 * - É apagada quando o servidor confirma um salvamento igual à cópia, quando a pessoa descarta a
 *   recuperação, ao sair da conta (todas as chaves `nexhub.draft.*`), ao entrar com outra conta
 *   (as chaves de outro `userId`) e depois de 7 dias (privacidade em máquina compartilhada).
 * - Só o painel usa estas chaves; o casco público nunca as lê (R16).
 */

import { DRAFT_PREFIX, draftKeys, draftsLocked, safeRemove } from "../../../../local-drafts.ts";

export {
  browserStorage,
  clearAllDrafts,
  clearOtherUsersDrafts,
  DRAFT_PREFIX,
  draftsLocked,
} from "../../../../local-drafts.ts";

/** Cópias mais velhas que isso são descartadas ao abrir o editor (FR-017a). */
export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Tipos de documento editáveis com salvamento automático (páginas e globais). */
export type DraftKind = "page" | "nav" | "header" | "footer" | "theme" | "section" | "template";

export interface LocalDraft<T = unknown> {
  /** Versão do documento no servidor sobre a qual as alterações foram feitas. */
  version: number;
  /** Momento da gravação da cópia (ms desde 1970). */
  savedAt: number;
  /** Conteúdo não salvo (para páginas: título, "somente com login" e documento). */
  doc: T;
}

export type WriteResult = { ok: true } | { ok: false; reason: "quota" | "unavailable" };

/** Chave da cópia de um documento para uma pessoa. */
export function draftKey(userId: number, kind: DraftKind, idOrKey: number | string): string {
  return `${DRAFT_PREFIX}${userId}.${kind}.${idOrKey}`;
}

/** Erro de cota esgotada nos navegadores atuais (e nos nomes antigos do Firefox). */
export function isQuotaError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const { name, code } = err as { name?: unknown; code?: unknown };
  return (
    name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED" || code === 22 || code === 1014
  );
}

function parse(raw: string | null): LocalDraft | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { version, savedAt, doc } = value as Record<string, unknown>;
  if (!Number.isInteger(version) || (version as number) < 1) return null;
  if (typeof savedAt !== "number" || !Number.isFinite(savedAt)) return null;
  if (doc === undefined) return null;
  return { version: version as number, savedAt, doc };
}

function expired(draft: LocalDraft, now: number): boolean {
  return now - draft.savedAt > DRAFT_MAX_AGE_MS;
}

/** Grava a cópia (síncrono). Cota esgotada vira `{ ok: false, reason: "quota" }`, sem exceção. */
export function writeDraft<T>(storage: Storage | null, key: string, draft: LocalDraft<T>): WriteResult {
  // depois de sair da conta não grava nada (a limpeza do `logout` vale até a próxima entrada)
  if (draftsLocked()) return { ok: true };
  if (!storage) return { ok: false, reason: "unavailable" };
  try {
    storage.setItem(key, JSON.stringify(draft));
    return { ok: true };
  } catch (err) {
    // não deixa uma cópia antiga no lugar da nova: ela levaria a uma recuperação errada
    safeRemove(storage, key);
    return { ok: false, reason: isQuotaError(err) ? "quota" : "unavailable" };
  }
}

/**
 * Lê a cópia; uma cópia ilegível ou com mais de 7 dias é apagada e dá `null`. O conteúdo vem como
 * gravado (`unknown`): quem recupera confere o formato antes de usar.
 */
export function readDraft(storage: Storage | null, key: string, now = Date.now()): LocalDraft | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const draft = parse(raw);
  if (!draft || expired(draft, now)) {
    safeRemove(storage, key);
    return null;
  }
  return draft;
}

export function removeDraft(storage: Storage | null, key: string): void {
  if (storage) safeRemove(storage, key);
}

/** Apaga as cópias com mais de 7 dias (ou ilegíveis), de qualquer pessoa. Devolve quantas. */
export function purgeExpiredDrafts(storage: Storage | null, now = Date.now()): number {
  if (!storage) return 0;
  let removed = 0;
  for (const key of draftKeys(storage)) {
    let draft: LocalDraft | null = null;
    try {
      draft = parse(storage.getItem(key));
    } catch {
      draft = null;
    }
    if (!draft || expired(draft, now)) {
      safeRemove(storage, key);
      removed++;
    }
  }
  return removed;
}
