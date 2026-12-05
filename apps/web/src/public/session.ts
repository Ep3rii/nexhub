/**
 * Sessão do site público (T106; FR-037b, FR-037c; research R16).
 *
 * Estado só em memória (nada de sessão vai para o armazenamento do navegador, R16). Os gatilhos
 * da FR-037c:
 * - **sair** (`signOut`): limpa o estado, avisa as outras abas por
 *   `BroadcastChannel("nexhub-sessao")`, e elas limpam o estado na hora (bem abaixo de 1 s);
 * - **`401` em conteúdo restrito** (`expire`): a sessão terminou ou a conta foi desativada;
 * - **volta à aba**: a sessão é relida em `visibilitychange` (aba visível de novo) e em
 *   `pageshow` com `persisted` (página restaurada do cache de ida e volta);
 * - **navegação**: o casco busca `/public/chrome` a cada navegação e chama `reconcile` com a
 *   sessão que o servidor viu.
 *
 * Cada limpeza incrementa `epoch`: quem exibe conteúdo restrito (o `PageView`) o descarta na hora
 * e busca de novo.
 */
import { useSyncExternalStore } from "react";
import { fetchSession, type SessionInfo } from "./api.ts";

export const SESSION_CHANNEL = "nexhub-sessao";

export type SessionState =
  | { status: "unknown"; epoch: number }
  | { status: "anonymous"; epoch: number; ended: boolean }
  | {
      status: "authenticated";
      epoch: number;
      displayName: string;
      csrfToken: string;
      mustChangePassword: boolean;
    };

type Message = { type: "signed-out" } | { type: "signed-in" } | { type: "changed" };

const isMessage = (v: unknown): v is Message =>
  typeof v === "object" &&
  v !== null &&
  ["signed-out", "signed-in", "changed"].includes((v as { type?: unknown }).type as string);

/** Dependências trocáveis nos testes. */
export interface SessionDeps {
  fetchSession: (signal?: AbortSignal) => Promise<SessionInfo>;
  channel: () => BroadcastChannel | null;
}

const defaultDeps: SessionDeps = {
  fetchSession,
  channel: () => (typeof BroadcastChannel === "function" ? new BroadcastChannel(SESSION_CHANNEL) : null),
};

export function createSessionStore(deps: SessionDeps = defaultDeps) {
  let state: SessionState = { status: "unknown", epoch: 0 };
  const listeners = new Set<() => void>();
  let channel: BroadcastChannel | null = null;
  let refreshing: AbortController | null = null;
  let started = false;

  const emit = () => {
    for (const l of [...listeners]) l();
  };
  const set = (next: SessionState) => {
    state = next;
    emit();
  };
  const post = (msg: Message) => {
    try {
      channel?.postMessage(msg);
    } catch {
      // canal fechado: as outras abas relêem a sessão ao voltar (visibilitychange)
    }
  };

  /** Limpa o estado (conteúdo restrito some); `ended` mostra "Sua sessão terminou". */
  function clear(ended: boolean): void {
    refreshing?.abort();
    refreshing = null;
    set({ status: "anonymous", epoch: state.epoch + 1, ended });
  }

  function apply(info: SessionInfo): void {
    if (!info.authenticated) {
      // quem estava dentro e deixou de estar: a sessão terminou (expirou ou conta desativada)
      if (state.status === "authenticated") clear(true);
      else if (state.status === "unknown") set({ status: "anonymous", epoch: state.epoch, ended: false });
      return;
    }
    const same =
      state.status === "authenticated" &&
      state.displayName === info.displayName &&
      state.csrfToken === info.csrfToken &&
      state.mustChangePassword === info.mustChangePassword;
    if (same) return;
    // outra conta (ou a mesma com outro token): o que estava na tela é descartado
    const epoch = state.status === "authenticated" ? state.epoch + 1 : state.epoch;
    set({
      status: "authenticated",
      epoch,
      displayName: info.displayName,
      csrfToken: info.csrfToken,
      mustChangePassword: info.mustChangePassword,
    });
  }

  /** Relê `GET /public/auth/session`. Falha de rede mantém o estado atual. */
  async function refresh(): Promise<void> {
    refreshing?.abort();
    const ctrl = new AbortController();
    refreshing = ctrl;
    try {
      const info = await deps.fetchSession(ctrl.signal);
      if (refreshing === ctrl) apply(info);
    } catch {
      if (state.status === "unknown" && refreshing === ctrl) {
        set({ status: "anonymous", epoch: state.epoch, ended: false });
      }
    } finally {
      if (refreshing === ctrl) refreshing = null;
    }
  }

  const onMessage = (e: MessageEvent) => {
    if (!isMessage(e.data)) return;
    if (e.data.type === "signed-out") {
      // FR-037c: o conteúdo restrito some já, sem esperar a rede
      if (state.status === "authenticated") clear(false);
      void refresh();
    } else {
      void refresh();
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") void refresh();
  };
  const onPageShow = (e: PageTransitionEvent) => {
    if (e.persisted) void refresh();
  };

  return {
    getState: (): SessionState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Liga o canal entre abas e os gatilhos de releitura; idempotente. */
    start(): void {
      if (started) return;
      started = true;
      channel = deps.channel();
      channel?.addEventListener("message", onMessage);
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("pageshow", onPageShow);
      void refresh();
    },
    stop(): void {
      if (!started) return;
      started = false;
      refreshing?.abort();
      refreshing = null;
      channel?.removeEventListener("message", onMessage);
      channel?.close();
      channel = null;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
    },
    refresh,
    /** Login bem-sucedido nesta aba. */
    signedIn(info: { displayName: string; csrfToken: string; mustChangePassword: boolean }): void {
      apply({ authenticated: true, ...info });
      post({ type: "signed-in" });
    },
    /** Troca obrigatória concluída: relê a sessão aqui e nas outras abas. */
    changed(): void {
      void refresh();
      post({ type: "changed" });
    },
    /** Saída explícita: limpa aqui e avisa as outras abas (FR-037c). */
    signOut(): void {
      clear(false);
      post({ type: "signed-out" });
    },
    /** `401` em conteúdo restrito: a sessão terminou (expirou ou conta desativada). */
    expire(): void {
      if (state.status === "authenticated") clear(true);
    },
    /**
     * Confere a sessão vista pelo servidor em `/public/chrome` (a cada navegação). Se divergir do
     * estado local, relê `/public/auth/session`.
     */
    reconcile(serverSession: { displayName: string } | null): void {
      const local = state.status === "authenticated";
      if (state.status === "unknown") return;
      if (local !== (serverSession !== null)) void refresh();
    },
  };
}

export type SessionStore = ReturnType<typeof createSessionStore>;

/** Sessão única do casco público. */
export const session: SessionStore = createSessionStore();

/** Estado atual da sessão (re-renderiza a cada mudança). */
export function useSession(store: SessionStore = session): SessionState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}
