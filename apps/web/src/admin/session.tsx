import { type Action, loginResponseSchema, type MeResponse, meResponseSchema } from "@nexhub/shared";
import { createContext, type ReactNode, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type ApiClient, createApiClient } from "./api/client.ts";

/**
 * Sessão do painel (T069): carrega `/auth/me`, guarda o token CSRF no cliente, volta para o
 * login em `401` e para a troca de senha em `must_change_password`.
 */

export type SessionState =
  | { status: "loading" }
  | { status: "anonymous"; expired: boolean }
  | { status: "ready"; me: MeResponse };

export interface SessionValue {
  state: SessionState;
  api: ApiClient;
  login(username: string, password: string): Promise<void>;
  logout(): Promise<void>;
  /** Recarrega `/auth/me` (após trocar a senha ou mudar permissões). */
  refresh(): Promise<void>;
  /** O usuário tem a ação no recurso, em qualquer alcance? Administrador tem tudo. */
  can(resource: string, action: Action): boolean;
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
      }),
    [fetch],
  );

  const refresh = useCallback(async () => {
    try {
      const me = await api.get("/auth/me", meResponseSchema);
      api.setCsrfToken(me.csrfToken);
      setState({ status: "ready", me });
    } catch (err) {
      // 401 já levou ao login pelo `onUnauthenticated`; outros erros sobem para a tela
      if (stateRef.current.status === "loading") setState({ status: "anonymous", expired: false });
      throw err;
    }
  }, [api]);

  useEffect(() => {
    refresh().catch(() => {});
  }, [refresh]);

  const login = useCallback(
    async (username: string, password: string) => {
      const res = await api.post("/auth/login", { username, password }, loginResponseSchema);
      api.setCsrfToken(res.csrfToken);
      await refresh();
    },
    [api, refresh],
  );

  const logout = useCallback(async () => {
    try {
      await api.post("/auth/logout", undefined, null);
    } finally {
      api.setCsrfToken(null);
      setState({ status: "anonymous", expired: false });
    }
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
    () => ({ state, api, login, logout, refresh, can }),
    [state, api, login, logout, refresh, can],
  );
  return <SessionContext value={value}>{children}</SessionContext>;
}
