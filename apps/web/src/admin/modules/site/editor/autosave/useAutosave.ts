import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, describeError } from "../../../../api/client.ts";
import { type DraftSaved, type ThemeRef, themeRefSchema } from "../../api.ts";
import {
  browserStorage,
  draftsLocked,
  purgeExpiredDrafts,
  readDraft,
  removeDraft,
  writeDraft,
} from "./draft-storage.ts";

/**
 * Salvamento automático do rascunho (FR-017a, research R25), para páginas e globais:
 *
 * - com alterações não salvas, salva **30 s** depois da primeira alteração ainda não salva (e de
 *   novo a cada 30 s enquanto houver edição); também ao sair do editor (desmontagem na troca de
 *   tela, `visibilitychange` para `hidden`, `pagehide`). Nunca dois salvamentos ao mesmo tempo, e
 *   nunca publica. Cada envio leva `autosave: true` e o `themeVersionId` do tema em uso;
 * - na saída, usa `fetch` com `keepalive` só quando o corpo tem até **60 KiB** (o teto do
 *   navegador é 64 KiB; a folga cobre os cabeçalhos). Acima disso valem a cópia local e o aviso
 *   `beforeunload`;
 * - guarda a cópia local (`draft-storage.ts`) 1 s depois de cada mudança e de forma síncrona em
 *   `pagehide`, `beforeunload` e `visibilitychange`; apaga a cópia quando o servidor confirma um
 *   salvamento com o mesmo conteúdo; avisa quando a cota acaba (`QuotaExceededError`);
 * - `409 version_mismatch` **para** o salvamento automático e mostra o aviso com "Recarregar";
 * - `400 contrast_insufficient` (tema publicado durante a edição) troca o tema do editor
 *   (`onTheme`) e **pausa** os salvamentos automáticos até a verificação local passar de novo
 *   (`contrastProblems` vazio depois de uma edição); o Salvar manual continua disponível;
 * - ao abrir, descarta cópias com mais de 7 dias e oferece "Recuperar alterações não salvas"
 *   quando há cópia mais nova que o rascunho do servidor. Recuperar sobre uma versão salva por
 *   outra pessoa só é gravado quando a pessoa confirma com o Salvar manual.
 *
 * O editor remonta o hook por documento (`key`): a oferta de recuperação é lida na montagem.
 */

export const AUTOSAVE_INTERVAL_MS = 30_000;
export const LOCAL_COPY_DELAY_MS = 1_000;
/** Maior corpo enviado com `keepalive` (o navegador garante 64 KiB; 4 KiB de folga). */
export const KEEPALIVE_MAX_BYTES = 60 * 1024;

/** O que o editor transforma no corpo do `PUT …/draft`. */
export interface AutosaveRequest<C> {
  content: C;
  version: number;
  autosave: boolean;
  themeVersionId: number | undefined;
}

export type AutosaveStatus = "saved" | "saving" | "unsaved";

export type AutosaveProblem =
  /** `409 version_mismatch`: o salvamento automático parou. */
  | { kind: "conflict" }
  /** `400 contrast_insufficient`: salvamentos automáticos pausados até o contraste passar. */
  | { kind: "contrast"; count: number; paths: string[] }
  /** Cópia recuperada sobre uma versão mais nova: espera o Salvar manual. */
  | { kind: "confirm" }
  /** Outra falha; `retry` = tenta de novo no próximo ciclo, senão só depois de uma edição. */
  | {
      kind: "error";
      message: string;
      reference: string | undefined;
      retry: boolean;
      /** Bloco recusado (`content_invalid`) e o motivo, quando o servidor os informa. */
      block?: RefusedBlock;
    };

export interface RefusedBlock {
  path: string;
  message: string;
}

export interface Recovery<C> {
  /** Quando a cópia foi guardada (ms). */
  savedAt: number;
  /** Versão de base da cópia. */
  version: number;
  doc: C;
  /** Outra pessoa (ou aba) salvou depois da versão de base da cópia. */
  overwrites: boolean;
}

export interface AutosaveOptions<C, B> {
  /** Chave da cópia local (`draftKey(...)`); `null` = sem cópia local. */
  storageKey: string | null;
  /** Conteúdo atual (identidade nova a cada edição). */
  content: C;
  /** O conteúdo difere do último salvo. */
  dirty: boolean;
  /** `version` do documento ao abrir. */
  initialVersion: number;
  /** `savedAt` do rascunho no servidor ao abrir (indicador e oferta de recuperação). */
  serverSavedAt?: string | number | null | undefined;
  /** Versão do tema publicado em uso no editor. */
  themeVersionId?: number | undefined;
  /** Monta o corpo do `PUT …/draft`. */
  toBody: (request: AutosaveRequest<C>) => B;
  /** Envia o corpo (`site.pages.saveDraft` ou `site.globals.saveDraft`). */
  send: (body: B, opts: { keepalive: boolean }) => Promise<DraftSaved>;
  /** Salvamento confirmado com `content` (o editor marca como salvo, `markSaved`). */
  onSaved: (content: C, result: DraftSaved) => void;
  /** O servidor mandou outro tema publicado (troque a paleta e recalcule o contraste). */
  onTheme?: ((theme: ThemeRef) => void) | undefined;
  /** Problemas de contraste da verificação local, com o tema atual. */
  contrastProblems?: readonly { path: string }[] | undefined;
  /** Confere o formato de uma cópia recuperada; inválida é apagada. */
  isContent?: ((value: unknown) => value is C) | undefined;
  /** `false` desliga o salvamento automático (ex.: sem permissão de editar). */
  enabled?: boolean | undefined;
  intervalMs?: number | undefined;
  localCopyDelayMs?: number | undefined;
  storage?: Storage | null | undefined;
  now?: (() => number) | undefined;
}

export interface Autosave<C> {
  status: AutosaveStatus;
  /** Último salvamento confirmado (ms), ou `null`. */
  savedAt: number | null;
  /** `version` atual do documento (para publicar, enviar etc.). */
  version: number;
  problem: AutosaveProblem | null;
  /** A cópia local não pôde ser guardada (cota esgotada ou armazenamento bloqueado). */
  localCopyFailed: boolean;
  recovery: Recovery<C> | null;
  /** "Salvar" manual (`autosave: false`); o erro sobe para a tela. */
  save: () => Promise<DraftSaved>;
  /** Aceita a recuperação: devolve o conteúdo da cópia para o editor aplicar. */
  recover: () => C | null;
  /** Descarta a recuperação e apaga a cópia (também a já aceita que o editor não conseguiu ler). */
  discardRecovery: () => void;
}

/** Bytes do corpo em UTF-8 sem codificar textos que já passam do limite. */
export function bodyBytes(body: unknown): number {
  const json = JSON.stringify(body) ?? "";
  // cada unidade UTF-16 vira pelo menos 1 byte: texto longo já passa do limite
  if (json.length > KEEPALIVE_MAX_BYTES) return json.length;
  return new TextEncoder().encode(json).length;
}

function toMs(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function sameContent(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function issuePaths(err: ApiError): string[] {
  const out: string[] = [];
  for (const issue of err.issues ?? []) {
    const path = (issue as { path?: unknown } | null)?.path;
    if (typeof path === "string") out.push(path);
  }
  return out;
}

const NODE_PATH = /^nodes\[\d+\](\.children\[\d+\])*$/;

/** Primeiro bloco recusado por `content_invalid` (ex.: Diretório com uma categoria excluída). */
export function refusedBlock(err: unknown): RefusedBlock | undefined {
  if (!(err instanceof ApiError) || err.reason !== "content_invalid") return undefined;
  for (const issue of err.issues ?? []) {
    const { path, message } = (issue ?? {}) as { path?: unknown; message?: unknown };
    if (typeof path === "string" && NODE_PATH.test(path))
      return { path, message: typeof message === "string" ? message : "" };
  }
  return undefined;
}

/** Erros transitórios: tenta de novo no próximo ciclo de 30 s. */
function transient(err: ApiError): boolean {
  return ["network", "maintenance", "internal", "locked", "unauthenticated"].includes(err.code);
}

/** Ao fechar a aba só vale o envio com `keepalive` (corpo de até 60 KiB). */
function fitsKeepalive<C, B>(o: AutosaveOptions<C, B>, version: number): boolean {
  const body = o.toBody({ content: o.content, version, autosave: true, themeVersionId: o.themeVersionId });
  return bodyBytes(body) <= KEEPALIVE_MAX_BYTES;
}

type Pause =
  | { kind: "conflict" }
  | { kind: "contrast"; at: unknown; serverPaths: string[] }
  | { kind: "confirm" }
  | { kind: "error"; at: unknown };

export function useAutosave<C, B>(options: AutosaveOptions<C, B>): Autosave<C> {
  const opts = useRef(options);
  opts.current = options;
  const intervalMs = options.intervalMs ?? AUTOSAVE_INTERVAL_MS;
  const copyDelay = options.localCopyDelayMs ?? LOCAL_COPY_DELAY_MS;
  const enabled = options.enabled ?? true;
  const now = useCallback(() => (opts.current.now ?? Date.now)(), []);
  const storage = useCallback(
    () => (opts.current.storage === undefined ? browserStorage() : opts.current.storage),
    [],
  );

  const versionRef = useRef(options.initialVersion);
  const [version, setVersion] = useState(options.initialVersion);
  /** Base da cópia recuperada sobre a versão de outra pessoa, até um salvamento ser aceito. */
  const recoveredBase = useRef<number | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(() => toMs(options.serverSavedAt));
  const [saving, setSaving] = useState(false);
  /** Conta os envios terminados: recomeça o ciclo mesmo quando "salvando" nem chega à tela. */
  const [finished, setFinished] = useState(0);
  const inFlight = useRef<Promise<DraftSaved> | null>(null);
  const [pause, setPauseState] = useState<Pause | null>(null);
  const pauseRef = useRef<Pause | null>(null);
  const setPause = useCallback((p: Pause | null) => {
    pauseRef.current = p;
    setPauseState(p);
  }, []);
  const [error, setError] = useState<Extract<AutosaveProblem, { kind: "error" }> | null>(null);
  const [localCopyFailed, setLocalCopyFailed] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ---------------------------------------------------------------- oferta de recuperação

  const [recovery, setRecovery] = useState<Recovery<C> | null>(() => {
    const o = options;
    const store = o.storage === undefined ? browserStorage() : o.storage;
    const at = (o.now ?? Date.now)();
    // cópias com mais de 7 dias (de qualquer documento) somem ao abrir o editor
    purgeExpiredDrafts(store, at);
    if (!o.storageKey) return null;
    const copy = readDraft(store, o.storageKey, at);
    if (!copy) return null;
    const serverAt = toMs(o.serverSavedAt);
    const valid = o.isContent ? o.isContent(copy.doc) : true;
    // cópia ilegível, mais velha que o rascunho do servidor ou igual a ele: nada a recuperar
    if (!valid || (serverAt !== null && copy.savedAt <= serverAt) || sameContent(copy.doc, o.content)) {
      removeDraft(store, o.storageKey);
      return null;
    }
    return {
      savedAt: copy.savedAt,
      version: copy.version,
      doc: copy.doc as C,
      overwrites: copy.version !== o.initialVersion,
    };
  });
  const recoveryRef = useRef(recovery);
  recoveryRef.current = recovery;

  // ---------------------------------------------------------------- cópia local

  /** Grava a cópia agora (síncrono). Não sobrescreve uma cópia ainda oferecida para recuperação. */
  const writeCopy = useCallback(() => {
    if (copyTimer.current) {
      clearTimeout(copyTimer.current);
      copyTimer.current = null;
    }
    const o = opts.current;
    if (!o.storageKey || !o.dirty || recoveryRef.current) return;
    const result = writeDraft(storage(), o.storageKey, {
      // sem confirmar e reabrindo, a recuperação tem de avisar de novo que substitui
      version: recoveredBase.current ?? versionRef.current,
      savedAt: now(),
      doc: o.content,
    });
    setLocalCopyFailed(!result.ok);
  }, [now, storage]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: cada mudança do conteúdo recomeça a espera de 1 s
  useEffect(() => {
    if (!options.dirty || !options.storageKey) return;
    copyTimer.current = setTimeout(writeCopy, copyDelay);
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = null;
    };
  }, [options.content, options.dirty, options.storageKey, copyDelay, writeCopy]);

  // de volta ao conteúdo salvo (ex.: desfazer tudo): a cópia não tem mais o que guardar
  useEffect(() => {
    if (options.dirty || !options.storageKey || recoveryRef.current) return;
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = null;
    removeDraft(storage(), options.storageKey);
  }, [options.dirty, options.storageKey, storage]);

  // ---------------------------------------------------------------- salvar

  const handleError = useCallback(
    (err: unknown, content: C, manual: boolean) => {
      if ((err as Error)?.name === "AbortError") return;
      // a cópia local guarda o que não foi salvo, seja qual for a falha
      writeCopy();
      if (err instanceof ApiError && err.reason === "version_mismatch") {
        setError(null);
        setPause({ kind: "conflict" });
        return;
      }
      if (
        err instanceof ApiError &&
        (err.reason === "contrast_insufficient" || err.reason === "contrast_image_overlay")
      ) {
        const theme = themeRefSchema.safeParse(err.details?.theme);
        if (theme.success) opts.current.onTheme?.(theme.data);
        setError(null);
        setPause({ kind: "contrast", at: content, serverPaths: issuePaths(err) });
        return;
      }
      // a falha do Salvar manual aparece na tela que chamou; aqui só as do automático
      if (manual) return;
      const { message, reference } = describeError(err);
      const retry = err instanceof ApiError ? transient(err) : true;
      const block = refusedBlock(err);
      setError({ kind: "error", message, reference, retry, ...(block ? { block } : {}) });
      // recusa que não muda sozinha (ex.: conteúdo inválido): espera uma edição
      if (!retry) setPause({ kind: "error", at: content });
    },
    [setPause, writeCopy],
  );

  const perform = useCallback(
    async (manual: boolean, exit: boolean): Promise<DraftSaved> => {
      const o = opts.current;
      const content = o.content;
      const body = o.toBody({
        content,
        version: versionRef.current,
        autosave: !manual,
        themeVersionId: o.themeVersionId,
      });
      const keepalive = exit && bodyBytes(body) <= KEEPALIVE_MAX_BYTES;
      setSaving(true);
      const promise = o.send(body, { keepalive });
      inFlight.current = promise;
      try {
        const result = await promise;
        versionRef.current = result.version;
        recoveredBase.current = null;
        setVersion(result.version);
        setSavedAt(toMs(result.savedAt) ?? now());
        if (result.theme) opts.current.onTheme?.(result.theme);
        setError(null);
        // gravação aceita: nenhuma pausa vale mais (o conflito só sai pelo Salvar manual aceito)
        if (pauseRef.current) setPause(null);
        // o servidor confirmou exatamente o conteúdo atual: a cópia local não serve mais
        if (opts.current.content === content && opts.current.storageKey) {
          if (copyTimer.current) clearTimeout(copyTimer.current);
          copyTimer.current = null;
          removeDraft(storage(), opts.current.storageKey);
        }
        opts.current.onSaved(content, result);
        return result;
      } catch (err) {
        handleError(err, content, manual);
        throw err;
      } finally {
        if (inFlight.current === promise) inFlight.current = null;
        setSaving(false);
        setFinished((n) => n + 1);
      }
    },
    [handleError, now, setPause, storage],
  );

  /** Salvamento automático, se cabe agora (com alterações, sem pausa e sem outro em andamento). */
  const autoSave = useCallback(
    (exit: boolean) => {
      const o = opts.current;
      if (!(o.enabled ?? true) || !o.dirty || pauseRef.current || inFlight.current) return;
      if (exit && !fitsKeepalive(o, versionRef.current)) return;
      perform(false, exit).catch(() => {});
    },
    [perform],
  );

  // ciclo de 30 s: começa na primeira alteração não salva e recomeça depois de cada envio
  // biome-ignore lint/correctness/useExhaustiveDependencies: `finished` recomeça o ciclo depois de cada envio
  useEffect(() => {
    if (!enabled || !options.dirty || saving || pause) return;
    const timer = setTimeout(() => autoSave(false), intervalMs);
    return () => clearTimeout(timer);
  }, [enabled, options.dirty, saving, pause, intervalMs, autoSave, finished]);

  // pausas que acabam com uma edição: contraste local de novo aprovado, ou outra recusa
  const { content, contrastProblems } = options;
  useEffect(() => {
    // `pause` nas dependências: a edição pode ter sido feita antes de a recusa chegar
    if (!pause) return;
    if (pause.kind === "error" && content !== pause.at) {
      setError(null);
      setPause(null);
    } else if (pause.kind === "contrast" && content !== pause.at && (contrastProblems?.length ?? 0) === 0) {
      setPause(null);
    }
  }, [content, contrastProblems, pause, setPause]);

  // ---------------------------------------------------------------- saída do editor

  useEffect(() => {
    const onPageHide = () => {
      writeCopy();
      autoSave(true);
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      writeCopy();
      const o = opts.current;
      if (!o.dirty) return;
      // sem envio garantido (grande demais, pausado, cópia local falhou): pede confirmação
      const blocked = pauseRef.current !== null || !(o.enabled ?? true);
      const copyFailed = o.storageKey ? !storageHas(storage(), o.storageKey) : true;
      if (blocked || copyFailed || !fitsKeepalive(o, versionRef.current)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") return;
      writeCopy();
      const o = opts.current;
      if (!(o.enabled ?? true) || !o.dirty || pauseRef.current || inFlight.current) return;
      // a aba só ficou oculta: o envio normal serve; `keepalive` quando cabe (pode fechar já)
      perform(false, true).catch(() => {});
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [autoSave, perform, storage, writeCopy]);

  // troca de tela no painel: salva sempre (a página continua aberta, o envio normal termina);
  // depois do `logout` não há sessão nem cópia a guardar
  useEffect(
    () => () => {
      if (draftsLocked()) return;
      writeCopy();
      const o = opts.current;
      if (!(o.enabled ?? true) || !o.dirty || pauseRef.current || inFlight.current) return;
      perform(false, true).catch(() => {});
    },
    [perform, writeCopy],
  );

  // ---------------------------------------------------------------- ações

  const save = useCallback(async (): Promise<DraftSaved> => {
    // espera o salvamento em andamento: o manual sai com o `version` que ele devolver
    const running = inFlight.current;
    if (running) await running.catch(() => {});
    // o Salvar manual aceito confirma uma recuperação e encerra as pausas
    return perform(true, false);
  }, [perform]);

  const recover = useCallback((): C | null => {
    const r = recoveryRef.current;
    if (!r) return null;
    recoveryRef.current = null;
    setRecovery(null);
    // sobre a versão de outra pessoa: só grava quando a pessoa confirma (Salvar manual)
    if (r.overwrites) {
      recoveredBase.current = r.version;
      setPause({ kind: "confirm" });
    }
    return r.doc;
  }, [setPause]);

  const discardRecovery = useCallback(() => {
    const key = opts.current.storageKey;
    if (key) removeDraft(storage(), key);
    recoveryRef.current = null;
    setRecovery(null);
    // aceita e depois recusada pelo editor: nada foi recuperado, então não há o que confirmar
    recoveredBase.current = null;
    if (pauseRef.current?.kind === "confirm") setPause(null);
  }, [setPause, storage]);

  // ---------------------------------------------------------------- resultado

  let problem: AutosaveProblem | null = null;
  if (pause?.kind === "conflict") problem = { kind: "conflict" };
  else if (pause?.kind === "confirm") problem = { kind: "confirm" };
  else if (pause?.kind === "contrast") {
    const local = (contrastProblems ?? []).map((p) => p.path);
    const paths = local.length > 0 ? local : pause.serverPaths;
    problem = { kind: "contrast", count: paths.length, paths };
  } else if (error) problem = error;

  const status: AutosaveStatus = saving ? "saving" : options.dirty ? "unsaved" : "saved";
  return { status, savedAt, version, problem, localCopyFailed, recovery, save, recover, discardRecovery };
}

function storageHas(storage: Storage | null, key: string): boolean {
  try {
    return storage?.getItem(key) != null;
  } catch {
    return false;
  }
}
