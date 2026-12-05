/**
 * Cópia local das alterações não salvas (T089; FR-017a, research R25): chave por pessoa e
 * documento, `{ version, savedAt, doc }`, 7 dias de validade, cota esgotada sem exceção e limpeza
 * ao sair da conta e ao entrar com outra conta.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  clearAllDrafts,
  clearOtherUsersDrafts,
  DRAFT_MAX_AGE_MS,
  draftKey,
  isQuotaError,
  purgeExpiredDrafts,
  readDraft,
  removeDraft,
  writeDraft,
} from "./draft-storage.ts";

const NOW = Date.UTC(2026, 11, 5, 14, 32);
const doc = { title: "Serviços", loginOnly: false, doc: { format: 1, scope: "page", types: {}, nodes: [] } };

afterEach(() => localStorage.clear());

/** `Storage` cuja gravação estoura a cota. */
function fullStorage(): Storage {
  const inner = new Map<string, string>();
  return {
    get length() {
      return inner.size;
    },
    key: (i) => [...inner.keys()][i] ?? null,
    getItem: (k) => inner.get(k) ?? null,
    setItem: () => {
      throw new DOMException("cheio", "QuotaExceededError");
    },
    removeItem: (k) => {
      inner.delete(k);
    },
    clear: () => inner.clear(),
  };
}

describe("draft-storage", () => {
  it("chave nexhub.draft.<userId>.<kind>.<id|key>", () => {
    expect(draftKey(7, "page", 12)).toBe("nexhub.draft.7.page.12");
    expect(draftKey(7, "header", "header")).toBe("nexhub.draft.7.header.header");
  });

  it("grava e lê { version, savedAt, doc } no localStorage", () => {
    const key = draftKey(1, "page", 3);
    expect(writeDraft(localStorage, key, { version: 4, savedAt: NOW, doc })).toEqual({ ok: true });
    expect(JSON.parse(localStorage.getItem(key) ?? "null")).toEqual({ version: 4, savedAt: NOW, doc });
    expect(readDraft(localStorage, key, NOW + 1000)).toEqual({ version: 4, savedAt: NOW, doc });
    removeDraft(localStorage, key);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("cópia com mais de 7 dias ou ilegível é apagada ao ler", () => {
    const key = draftKey(1, "page", 3);
    writeDraft(localStorage, key, { version: 1, savedAt: NOW, doc });
    expect(readDraft(localStorage, key, NOW + DRAFT_MAX_AGE_MS)).not.toBeNull();
    expect(readDraft(localStorage, key, NOW + DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();

    localStorage.setItem(key, "{não é json");
    expect(readDraft(localStorage, key, NOW)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
    localStorage.setItem(key, JSON.stringify({ version: 0, savedAt: NOW, doc }));
    expect(readDraft(localStorage, key, NOW)).toBeNull();
  });

  it("purgeExpiredDrafts apaga só as cópias vencidas, de qualquer pessoa", () => {
    writeDraft(localStorage, draftKey(1, "page", 1), {
      version: 1,
      savedAt: NOW - DRAFT_MAX_AGE_MS - 1,
      doc,
    });
    writeDraft(localStorage, draftKey(2, "page", 2), { version: 1, savedAt: NOW - 1000, doc });
    localStorage.setItem("nexhub.site.name", "Portal");
    expect(purgeExpiredDrafts(localStorage, NOW)).toBe(1);
    expect(localStorage.getItem(draftKey(1, "page", 1))).toBeNull();
    expect(localStorage.getItem(draftKey(2, "page", 2))).not.toBeNull();
    expect(localStorage.getItem("nexhub.site.name")).toBe("Portal");
  });

  it("cota esgotada: devolve quota, sem exceção e sem deixar a cópia antiga", () => {
    const storage = fullStorage();
    const key = draftKey(1, "page", 1);
    expect(writeDraft(storage, key, { version: 1, savedAt: NOW, doc })).toEqual({
      ok: false,
      reason: "quota",
    });
    expect(writeDraft(null, key, { version: 1, savedAt: NOW, doc })).toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(isQuotaError(new DOMException("x", "QuotaExceededError"))).toBe(true);
    expect(isQuotaError({ name: "NS_ERROR_DOM_QUOTA_REACHED" })).toBe(true);
    expect(isQuotaError(new Error("x"))).toBe(false);
  });

  it("sair da conta apaga todas as chaves nexhub.draft.*; entrar apaga as de outra pessoa", () => {
    writeDraft(localStorage, draftKey(1, "page", 1), { version: 1, savedAt: NOW, doc });
    writeDraft(localStorage, draftKey(2, "page", 1), { version: 1, savedAt: NOW, doc });
    writeDraft(localStorage, draftKey(2, "footer", "footer"), { version: 1, savedAt: NOW, doc });
    localStorage.setItem("nexhub.draft.lixo", "x");
    localStorage.setItem("nexhub.site.name", "Portal");

    clearOtherUsersDrafts(2, localStorage);
    expect(localStorage.getItem(draftKey(1, "page", 1))).toBeNull();
    expect(localStorage.getItem("nexhub.draft.lixo")).toBeNull();
    expect(localStorage.getItem(draftKey(2, "page", 1))).not.toBeNull();
    expect(localStorage.getItem(draftKey(2, "footer", "footer"))).not.toBeNull();

    clearAllDrafts(localStorage);
    expect(Object.keys(localStorage).filter((k) => k.startsWith("nexhub.draft."))).toEqual([]);
    expect(localStorage.getItem("nexhub.site.name")).toBe("Portal");
    clearOtherUsersDrafts(2, localStorage);
  });

  it("depois de sair da conta nenhuma cópia é gravada até a próxima entrada", () => {
    clearAllDrafts(localStorage);
    expect(writeDraft(localStorage, draftKey(1, "page", 1), { version: 1, savedAt: NOW, doc })).toEqual({
      ok: true,
    });
    expect(localStorage.getItem(draftKey(1, "page", 1))).toBeNull();

    clearOtherUsersDrafts(1, localStorage);
    writeDraft(localStorage, draftKey(1, "page", 1), { version: 1, savedAt: NOW, doc });
    expect(localStorage.getItem(draftKey(1, "page", 1))).not.toBeNull();
  });
});
