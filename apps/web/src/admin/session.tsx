import { type Action, loginResponseSchema, type MeResponse, meResponseSchema } from "@nexhub/shared";
import { createContext, type ReactNode, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SESSION_CHANNEL } from "../public/session.ts";
import { type ApiClient, ApiError, createApiClient, describeError } from "./api/client.ts";
import { clearAllDrafts, clearOtherUsersDrafts } from "./local-drafts.ts";

/**
 * Sessão do painel (T069): carrega `/auth/me`, guarda o token CSRF no cliente, volta para o
 * login em `401` e para a troca de senha em `must_change_password`.
 */

export type SessionState =
  | { status: "loading" }
  | {
      status: "anonymous";
      expired: boolean;
      /** A carga inicial falhou por outro motivo que não falta de sessão (rede, manutenção, IP). */
      problem?: ReturnType<typeof describeError> | undefined;
    }
  | { status: "ready"; me: MeResponse };

export interface SessionValue {
  state: SessionState;
  api: ApiClient;
  /** A última resposta da API foi `503 maintenance` (some na próxima resposta de sucesso). */
  maintenance: boolean;
  login(username: string, password: string): Promise<void>;
  /** Encerra a sessão; se o servidor não confirmar, a sessão continua e o erro sobe para a tela. */
  logout(): Promise<void>;
  /** Recarrega `/auth/me` (após trocar a senha ou mudar permissões). */
  refresh(): Promise<void>;
  /** O usuário tem a ação no recurso, em qualquer alcance? Administrador tem tudo. */
  can(resource: string, action: Action): boolean;
}

/** A sessão do painel também vale no site: as abas dele tiram o conteúdo restrito já (FR-037c). */
function notifySiteTabs() {
  if (typeof BroadcastChannel !== "function") return;
  const channel = new BroadcastChannel(SESSION_CHANNEL);
  channel.postMessage({ type: "signed-out" });
  channel.close();
}

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = use(SessionContext);
  if (!value) throw new Error("useSession fora do SessionProvider");
  return value;
}

/** Atalho para telas que só existem com sessão. */
export function useMe(): MeResponse {
  const { state } = useSession();
  if (state.status !== "ready") throw new Error("useMe sem sessão");
  return state.me;
}

export function SessionProvider({
  children,
  fetch,
}: {
  children: ReactNode;
  fetch?: typeof globalThis.fetch;
}) {
  const [state, setState] = useState<SessionState>({ status: "loading" });
  const stateRef = useRef(state);
  stateRef.current = state;
  const [maintenance, setMaintenance] = useState(false);
  const maintenanceRef = useRef(maintenance);
  maintenanceRef.current = maintenance;

  const api = useMemo(
    () =>
      createApiClient({
        ...(fetch ? { fetch } : {}),
        onUnauthenticated: () => {
          // outra requisição já levou ao login: não apaga o aviso de "sessão terminou"
          if (stateRef.current.status === "anonymous") return;
          const wasLoggedIn = stateRef.current.status === "ready";
          setState({ status: "anonymous", expired: wasLoggedIn });
        },
        onMustChangePassword: () => {
          const current = stateRef.current;
          if (current.status === "ready" && !current.me.mustChangePassword) {
            setState({ status: "ready", me: { ...current.me, mustChangePassword: true } });
          }
        },
        onMaintenance: () => {
          if (!maintenanceRef.current) setMaintenance(true);
        },
        onSuccess: () => {
          if (maintenanceRef.current) setMaintenance(false);
        },
      }),
    [fetch],
  );

  const refresh = useCallback(async () => {
    try {
      const me = await api.get("/auth/me", meResponseSchema);
      api.setCsrfToken(me.csrfToken);
      // outra conta neste navegador: as cópias locais de rascunho de outra pessoa somem (FR-017a)
      clearOtherUsersDrafts(me.user.id);
      setState({ status: "ready", me });
    } catch (err) {
      // 401 já levou ao login pelo `onUnauthenticated`; na carga inicial, outros erros (rede,
      // manutenção, IP fora das faixas) aparecem na tela de login; depois disso sobem para a tela
      if (stateRef.current.status === "loading") {
        const noSession = err instanceof ApiError && err.code === "unauthenticated";
        setState({
          status: "anonymous",
          expired: false,
          problem: noSession ? undefined : describeError(err),
        });
      }
      throw err;
    }
  }, [api]);

  useEffect(() => {
    refresh().catch(() => {});
  }, [refresh]);

  const login = useCallback(
    async (username: string, password: string) => {
      // token CSRF pré-sessão (T051): par novo logo antes de cada envio
      const csrfToken = await api.preSessionCsrf();
      const res = await api.post("/auth/login", { username, password }, loginResponseSchema, { csrfToken });
      api.setCsrfToken(res.csrfToken);
      await refresh();
    },
    [api, refresh],
  );

  const logout = useCallback(async () => {
    try {
      await api.post("/auth/logout", undefined, null);
    } catch (err) {
      // sessão já encerrada no servidor (401) dá no mesmo; outros erros (rede, manutenção)
      // mantêm a sessão na tela para a pessoa tentar de novo
      if (!(err instanceof ApiError && err.code === "unauthenticated")) throw err;
    }
    api.setCsrfToken(null);
    notifySiteTabs();
    // sair da conta apaga as cópias locais de rascunho (`nexhub.draft.*`; FR-017a, research R25)
    clearAllDrafts();
    setState({ status: "anonymous", expired: false });
  }, [api]);

  const can = useCallback(
    (resource: string, action: Action) => {
      if (state.status !== "ready") return false;
      if (state.me.isAdmin) return true;
      return state.me.permissions.some((p) => p.resource === resource && p.action === action);
    },
    [state],
  );

  const value = useMemo(
    () => ({ state, api, maintenance, login, logout, refresh, can }),
    [state, api, maintenance, login, logout, refresh, can],
  );
  return <SessionContext value={value}>{children}</SessionContext>;
}
