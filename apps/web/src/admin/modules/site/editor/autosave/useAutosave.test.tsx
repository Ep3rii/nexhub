/**
 * Salvamento automático (T089; FR-017a, research R25): ciclo de 30 s com alterações, `autosave:
 * true` e `themeVersionId`, indicador, cópia local e sua limpeza, saída da aba com `keepalive`
 * só até 60 KiB, conflito `409`, pausa por contraste e recuperação ao reabrir.
 */
import { THEME_SEED } from "@nexhub/shared/site/theme";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../api/client.ts";
import type { DraftSaved, ThemeRef } from "../../api.ts";
import { AutosaveIndicator, AutosaveNotices, RecoveryPrompt } from "./AutosaveStatus.tsx";
import { clearAllDrafts, clearOtherUsersDrafts, draftKey, writeDraft } from "./draft-storage.ts";
import { AUTOSAVE_TEXT } from "./messages.ts";
import { type Autosave, KEEPALIVE_MAX_BYTES, useAutosave } from "./useAutosave.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Content = { text: string };
type Body = Content & { version: number; autosave: boolean; themeVersionId: number | undefined };
type Send = (body: Body, opts: { keepalive: boolean }) => Promise<DraftSaved>;

const KEY = draftKey(1, "page", 5);
const START = Date.UTC(2026, 11, 5, 14, 0);
const SERVER_SAVED = new Date(START - 60_000).toISOString();

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(START);
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
  localStorage.clear();
});

const ok = (): Send => async (body) => ({
  version: body.version + 1,
  rev: body.version + 1,
  savedAt: new Date(Date.now()).toISOString(),
  warnings: [],
});

interface Ctl {
  autosave: Autosave<Content>;
  setContent: (c: Content) => void;
  setProblems: (p: { path: string }[]) => void;
  themes: ThemeRef[];
}

interface MountOptions {
  send?: Send;
  initial?: Content;
  initialVersion?: number;
  serverSavedAt?: string;
  storage?: Storage | null;
}

/** Editor mínimo: conteúdo, último salvo, problemas de contraste locais e tema em uso. */
function Harness({ opts, send, ctl }: { opts: MountOptions; send: Send; ctl: Ctl }) {
  const [content, setContent] = useState<Content>(opts.initial ?? { text: "" });
  const [saved, setSaved] = useState<Content>(content);
  const [problems, setProblems] = useState<{ path: string }[]>([]);
  const [themeVersionId, setThemeVersionId] = useState(3);
  const autosave = useAutosave<Content, Body>({
    storageKey: KEY,
    content,
    dirty: content !== saved,
    initialVersion: opts.initialVersion ?? 1,
    serverSavedAt: opts.serverSavedAt ?? SERVER_SAVED,
    themeVersionId,
    toBody: (r) => ({
      ...r.content,
      version: r.version,
      autosave: r.autosave,
      themeVersionId: r.themeVersionId,
    }),
    send,
    onSaved: (c) => setSaved(c),
    onTheme: (t) => {
      ctl.themes.push(t);
      setThemeVersionId(t.versionId);
    },
    contrastProblems: problems,
    isContent: (v): v is Content => typeof (v as Content | null)?.text === "string",
    ...(opts.storage !== undefined ? { storage: opts.storage } : {}),
  });
  ctl.autosave = autosave;
  ctl.setContent = (c) => act(() => setContent(c));
  ctl.setProblems = (p) => act(() => setProblems(p));
  return (
    <>
      <AutosaveIndicator autosave={autosave} />
      <AutosaveNotices autosave={autosave} onReload={() => {}} onGoTo={() => {}} />
      <RecoveryPrompt autosave={autosave} onRecover={(c) => setContent(c)} />
    </>
  );
}

function mount(opts: MountOptions = {}) {
  const send = vi.fn(opts.send ?? ok());
  const ctl = { themes: [] } as unknown as Ctl;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<Harness opts={opts} send={send} ctl={ctl} />));
  return { send, ctl, el: host };
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const text = () => host?.textContent ?? "";
const indicator = () => host?.querySelector("[data-autosave]")?.textContent ?? "";
const stored = () =>
  JSON.parse(localStorage.getItem(KEY) ?? "null") as { version: number; doc: Content } | null;
const button = (label: string) =>
  [...(host?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === label);

describe("useAutosave", () => {
  it("salva 30 s depois da primeira alteração, com autosave e themeVersionId, e apaga a cópia local", async () => {
    const { send, ctl } = mount();
    expect(indicator()).toMatch(/^Salvo às \d\d:\d\d$/);
    ctl.setContent({ text: "a" });
    expect(indicator()).toBe(AUTOSAVE_TEXT.unsaved);

    await advance(1000);
    expect(stored()).toEqual({ version: 1, savedAt: START + 1000, doc: { text: "a" } });

    // uma edição no meio do ciclo não adia o salvamento
    await advance(19_000);
    ctl.setContent({ text: "ab" });
    expect(send).not.toHaveBeenCalled();
    await advance(10_000);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      { text: "ab", version: 1, autosave: true, themeVersionId: 3 },
      { keepalive: false },
    );
    expect(indicator()).toMatch(/^Salvo às \d\d:\d\d$/);
    expect(ctl.autosave.version).toBe(2);
    expect(localStorage.getItem(KEY)).toBeNull();

    // sem alterações, nada mais é enviado
    await advance(90_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("mostra Salvando… durante o envio e não envia dois ao mesmo tempo", async () => {
    let resolve: (v: DraftSaved) => void = () => {};
    const { send, ctl } = mount({ send: () => new Promise((r) => (resolve = r)) });
    ctl.setContent({ text: "a" });
    await advance(30_000);
    expect(indicator()).toBe(AUTOSAVE_TEXT.saving);
    ctl.setContent({ text: "ab" });
    await advance(60_000);
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ version: 2, rev: 2, savedAt: new Date().toISOString(), warnings: [] }));
    // ainda há alteração (a segunda edição): a cópia local continua e o ciclo recomeça
    expect(indicator()).toBe(AUTOSAVE_TEXT.unsaved);
    expect(stored()?.doc).toEqual({ text: "ab" });
  });

  it("409 version_mismatch para o salvamento automático e avisa, mantendo a cópia local", async () => {
    const { send, ctl } = mount({
      send: async () => {
        throw new ApiError({ status: 409, code: "conflict", reason: "version_mismatch", message: "x" });
      },
    });
    ctl.setContent({ text: "a" });
    await advance(30_000);
    expect(text()).toContain(AUTOSAVE_TEXT.conflict);
    expect(button(AUTOSAVE_TEXT.reload)).toBeDefined();
    expect(stored()?.doc).toEqual({ text: "a" });

    ctl.setContent({ text: "ab" });
    await advance(120_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("400 contrast_insufficient troca o tema, pausa e volta quando a verificação local passa", async () => {
    let fail = true;
    const { send, ctl } = mount({
      send: async (body) => {
        if (fail) {
          fail = false;
          throw new ApiError({
            status: 400,
            code: "validation",
            reason: "contrast_insufficient",
            message: "x",
            issues: [{ path: "0.0" }],
            details: { theme: { versionId: 9, doc: THEME_SEED } },
          });
        }
        return ok()(body, { keepalive: false });
      },
    });
    ctl.setContent({ text: "a" });
    await advance(30_000);
    expect(ctl.themes.map((t) => t.versionId)).toEqual([9]);
    expect(text()).toContain(AUTOSAVE_TEXT.contrast(1));
    expect(button(AUTOSAVE_TEXT.goToFirst)).toBeDefined();

    // a verificação local com o tema novo acha dois blocos
    ctl.setProblems([{ path: "0.0" }, { path: "1.0" }]);
    expect(text()).toContain(AUTOSAVE_TEXT.contrast(2));
    await advance(120_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(stored()?.doc).toEqual({ text: "a" });

    // ajustados os blocos, os salvamentos voltam sozinhos, já com o tema novo
    ctl.setContent({ text: "ajustado" });
    ctl.setProblems([]);
    expect(text()).not.toContain("contraste insuficiente");
    await advance(30_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[0]).toMatchObject({ text: "ajustado", autosave: true, themeVersionId: 9 });
  });

  it("o Salvar manual envia autosave: false e a falha sobe para a tela, sem aviso do automático", async () => {
    let fail = true;
    const { send, ctl } = mount({
      send: async (body) => {
        if (fail) {
          fail = false;
          throw new ApiError({ status: 0, code: "network", message: "Sem rede." });
        }
        return ok()(body, { keepalive: false });
      },
    });
    ctl.setContent({ text: "a" });
    await expect(act(() => ctl.autosave.save())).rejects.toBeInstanceOf(ApiError);
    expect(text()).not.toContain("Não foi possível salvar automaticamente");
    await act(() => ctl.autosave.save());
    expect(send.mock.calls.map((c) => c[0].autosave)).toEqual([false, false]);
    expect(indicator()).toMatch(/^Salvo às/);
  });

  it("falha de rede no automático avisa e tenta de novo no próximo ciclo", async () => {
    let fail = true;
    const { send, ctl } = mount({
      send: async (body) => {
        if (fail) {
          fail = false;
          throw new ApiError({ status: 0, code: "network", message: "Sem rede." });
        }
        return ok()(body, { keepalive: false });
      },
    });
    ctl.setContent({ text: "a" });
    await advance(30_000);
    expect(text()).toContain("Não foi possível salvar automaticamente. Sem rede.");
    await advance(30_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(text()).not.toContain("Não foi possível salvar automaticamente");
  });

  it("recusa que chega depois de uma edição: não aponta o bloco antigo e tenta de novo com a edição", async () => {
    let refuse: (e: ApiError) => void = () => {};
    let first = true;
    const { send, ctl } = mount({
      send: (body) => {
        if (!first) return ok()(body, { keepalive: false });
        first = false;
        return new Promise((_, reject) => {
          refuse = reject;
        });
      },
    });
    ctl.setContent({ text: "a" });
    await advance(30_000);
    ctl.setContent({ text: "corrigido" });
    await act(async () =>
      refuse(
        new ApiError({
          status: 400,
          code: "validation",
          reason: "content_invalid",
          message: "x",
          issues: [{ path: "nodes[0]", message: "Recusado." }],
        }),
      ),
    );
    expect(button(AUTOSAVE_TEXT.goToBlock)).toBeUndefined();
    await advance(30_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[0]).toMatchObject({ text: "corrigido" });
  });

  it("pagehide: cópia síncrona e envio com keepalive até 60 KiB", async () => {
    const { send, ctl } = mount();
    ctl.setContent({ text: "pequeno" });
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(stored()?.doc).toEqual({ text: "pequeno" });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ text: "pequeno", autosave: true }), {
      keepalive: true,
    });

    const before = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(before);
    });
    expect(before.defaultPrevented).toBe(false);
  });

  it("acima de 60 KiB: não envia ao fechar a aba; fica a cópia local e o aviso beforeunload", async () => {
    const { send, ctl } = mount();
    ctl.setContent({ text: "x".repeat(KEEPALIVE_MAX_BYTES) });
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(send).not.toHaveBeenCalled();
    expect(stored()?.doc.text.length).toBe(KEEPALIVE_MAX_BYTES);

    const before = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(before);
    });
    expect(before.defaultPrevented).toBe(true);
  });

  it("aba oculta salva na hora; desmontar o editor (troca de tela) também", async () => {
    const { send, ctl } = mount();
    ctl.setContent({ text: "a" });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    expect(send).toHaveBeenCalledTimes(1);
    await advance(0);

    ctl.setContent({ text: "ab" });
    act(() => root?.unmount());
    root = null;
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[0]).toMatchObject({ text: "ab", version: 2, autosave: true });
  });

  it("sair da conta: o editor que desmonta depois do logout não grava a cópia nem envia", async () => {
    const { send, ctl } = mount();
    ctl.setContent({ text: "a" });
    await advance(1000);
    expect(stored()?.doc).toEqual({ text: "a" });

    clearAllDrafts(localStorage);
    act(() => root?.unmount());
    root = null;
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(send).not.toHaveBeenCalled();
    clearOtherUsersDrafts(1, localStorage);
  });

  it("cota esgotada: avisa que a cópia local não foi guardada e mantém o aviso beforeunload", async () => {
    const full = {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => {
        throw new DOMException("cheio", "QuotaExceededError");
      },
      removeItem: () => {},
      clear: () => {},
    } as Storage;
    const { ctl } = mount({ storage: full });
    ctl.setContent({ text: "a" });
    await advance(1000);
    expect(text()).toContain(AUTOSAVE_TEXT.quota);
    const before = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(before);
    });
    expect(before.defaultPrevented).toBe(true);
  });

  describe("recuperação ao reabrir", () => {
    it("oferece a cópia mais nova que o rascunho do servidor; recuperar volta a salvar sozinho", async () => {
      writeDraft(localStorage, KEY, { version: 1, savedAt: START - 1000, doc: { text: "local" } });
      const { send, ctl } = mount();
      expect(text()).toContain(AUTOSAVE_TEXT.recoveryTitle);
      expect(text()).not.toContain(AUTOSAVE_TEXT.recoveryOverwrite);
      act(() => button(AUTOSAVE_TEXT.recover)?.click());
      expect(text()).not.toContain(AUTOSAVE_TEXT.recoveryTitle);
      expect(ctl.autosave.recovery).toBeNull();
      expect(indicator()).toBe(AUTOSAVE_TEXT.unsaved);
      await advance(30_000);
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ text: "local", version: 1 }), {
        keepalive: false,
      });
    });

    it("sobre a versão de outra pessoa: avisa e só grava com o Salvar manual", async () => {
      writeDraft(localStorage, KEY, { version: 1, savedAt: START - 1000, doc: { text: "local" } });
      const { send, ctl } = mount({ initialVersion: 2 });
      expect(text()).toContain(AUTOSAVE_TEXT.recoveryOverwrite);
      act(() => button(AUTOSAVE_TEXT.recover)?.click());
      expect(text()).toContain(AUTOSAVE_TEXT.confirmRecovered);
      await advance(120_000);
      expect(send).not.toHaveBeenCalled();
      await act(() => ctl.autosave.save());
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ text: "local", version: 2, autosave: false }),
        {
          keepalive: false,
        },
      );
      expect(text()).not.toContain(AUTOSAVE_TEXT.confirmRecovered);
      expect(localStorage.getItem(KEY)).toBeNull();
    });

    it("recuperada sobre a versão de outra pessoa e não confirmada: ao reabrir, avisa de novo", async () => {
      writeDraft(localStorage, KEY, { version: 1, savedAt: START - 1000, doc: { text: "local" } });
      const { send, ctl } = mount({ initialVersion: 2 });
      act(() => button(AUTOSAVE_TEXT.recover)?.click());
      ctl.setContent({ text: "local e mais" });
      act(() => root?.unmount());
      root = null;
      expect(send).not.toHaveBeenCalled();
      expect(stored()).toMatchObject({ version: 1, doc: { text: "local e mais" } });
      mount({ initialVersion: 2 });
      expect(text()).toContain(AUTOSAVE_TEXT.recoveryOverwrite);
    });

    it("descartar apaga a cópia", () => {
      writeDraft(localStorage, KEY, { version: 1, savedAt: START - 1000, doc: { text: "local" } });
      mount();
      act(() => button(AUTOSAVE_TEXT.discard)?.click());
      expect(text()).not.toContain(AUTOSAVE_TEXT.recoveryTitle);
      expect(localStorage.getItem(KEY)).toBeNull();
    });

    it("cópia mais velha que o rascunho do servidor, inválida ou com mais de 7 dias não é oferecida", () => {
      writeDraft(localStorage, KEY, { version: 1, savedAt: START - 120_000, doc: { text: "velha" } });
      const other = draftKey(1, "page", 99);
      writeDraft(localStorage, other, { version: 1, savedAt: START - 8 * 24 * 3600_000, doc: { text: "x" } });
      mount();
      expect(text()).not.toContain(AUTOSAVE_TEXT.recoveryTitle);
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(localStorage.getItem(other)).toBeNull();
      act(() => root?.unmount());
      root = null;

      writeDraft(localStorage, KEY, { version: 1, savedAt: START - 1000, doc: { outro: 1 } });
      mount();
      expect(text()).not.toContain(AUTOSAVE_TEXT.recoveryTitle);
      expect(localStorage.getItem(KEY)).toBeNull();
    });
  });
});
